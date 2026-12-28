import type { Ledger } from '../core/ledger'
import { type LedgerEntry, type SessionMeta } from '../core/model'

export const LEDGER_KEY = 'ledger'
export const LEDGER_RECENT_KEY = 'ledger.recent'
const MAX_BYTES = 220 * 1024
const THROTTLE_MS = 1200
const RECENT_CAP = 100

interface StorageLike {
  get(key: string): Promise<unknown>
  set(key: string, value: unknown): Promise<unknown>
}

export interface LedgerPersistShape {
  v: 1
  lastCheckpointAt: number
  entries: LedgerEntry[]
}

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function timestamp(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function outcome(value: unknown) {
  return value === 'success' || value === 'failure' || value === 'unconfirmed' ? value : undefined
}

/** Whitelist on both read and write: a future schema must not leak display strings into the ledger. */
function entryOf(raw: unknown): LedgerEntry | null {
  const e = record(raw)
  const { key, workspaceListId, state, readBy, reason } = e
  if (typeof key !== 'string' || !/^[stpw]:./.test(key) || typeof workspaceListId !== 'string' || !workspaceListId) return null
  if (state !== 'running' && state !== 'needs_you' && state !== 'finished_unseen' && state !== 'acknowledged') return null
  const entry: LedgerEntry = { kind: 'agent', key, workspaceListId, state, firstSeenAt: timestamp(e.firstSeenAt) ?? 0 }
  for (const id of ['sessionId', 'terminalId', 'paneKey'] as const) if (typeof e[id] === 'string') entry[id] = e[id]
  for (const at of ['stateStartedAt', 'finishedAt', 'acknowledgedAt', 'lastActivityAt'] as const) {
    const value = timestamp(e[at])
    if (value !== undefined) entry[at] = value
  }
  if (readBy === 'user' || readBy === 'auto' || readBy === 'focus') entry.readBy = readBy
  if (key.startsWith('w:') && (reason === 'unread' || reason === 'permission')) entry.reason = reason
  const result = outcome(e.outcome)
  if (result) entry.outcome = result
  const prior = record(e.priorUnseen)
  const finishedAt = timestamp(prior.finishedAt)
  if (finishedAt !== undefined) entry.priorUnseen = { finishedAt, outcome: outcome(prior.outcome) ?? 'unconfirmed' }
  return entry
}

export function migrateLedger(raw: unknown): LedgerPersistShape {
  const source = record(raw)
  return {
    v: 1, lastCheckpointAt: timestamp(source.lastCheckpointAt) ?? 0,
    entries: Array.isArray(source.entries) ? source.entries.map(entryOf).filter(e => e !== null) : []
  }
}

/** Each removed item saves its own JSON and one comma, unless it was the last item. */
export function trimToFit(shape: LedgerPersistShape): { shape: LedgerPersistShape; trimmed: number } {
  let bytes = utf8Bytes(JSON.stringify(shape))
  if (bytes <= MAX_BYTES) return { shape, trimmed: 0 }
  const oldest = shape.entries.filter(e => e.state === 'acknowledged')
    .sort((a, b) => (a.acknowledgedAt ?? a.firstSeenAt) - (b.acknowledgedAt ?? b.firstSeenAt))
  const drop = new Set<string>()
  for (const entry of oldest) {
    if (bytes <= MAX_BYTES) break
    drop.add(entry.key)
    bytes -= utf8Bytes(JSON.stringify(entry)) + Number(drop.size < shape.entries.length)
  }
  return { shape: { ...shape, entries: shape.entries.filter(e => !drop.has(e.key)) }, trimmed: drop.size }
}

function recentOf(raw: unknown): SessionMeta[] {
  const { sessions } = record(raw)
  if (!Array.isArray(sessions)) return []
  return sessions.slice(0, RECENT_CAP).flatMap(value => {
    const { key, agent, title, taskTitle } = record(value)
    const short = (s: unknown) => typeof s === 'string' ? s.slice(0, 120) : null
    return typeof key === 'string' ? [{ key, agent: short(agent), title: short(title), taskTitle: short(taskTitle) }] : []
  })
}

export class LedgerStore {
  degraded = false
  private timer?: ReturnType<typeof setTimeout>
  private writing = Promise.resolve()

  constructor(private storage: StorageLike, private onDegraded: () => void = () => {}) {}

  async load() {
    const [raw, cache] = await Promise.all([
      this.storage.get(LEDGER_KEY).catch(() => { this.degraded = true }),
      this.storage.get(LEDGER_RECENT_KEY).catch(() => null)
    ])
    return { ...migrateLedger(raw), recent: recentOf(cache) }
  }

  saveNow(ledger: Ledger, sessions: Record<string, SessionMeta>): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    // Capture before awaiting, then serialize commits so late host responses cannot roll a read back.
    const entries: LedgerEntry[] = []
    for (const e of ledger.all()) {
      if (e.state === 'running' && !e.priorUnseen && e.lastActivityAt === undefined) continue
      if (e.state === 'running' && e.priorUnseen) {
        Object.assign(e, e.priorUnseen, { state: 'finished_unseen', priorUnseen: undefined })
      }
      const clean = entryOf(e)
      if (clean) entries.push(clean)
    }
    const { shape } = trimToFit({ v: 1, lastCheckpointAt: Date.now(), entries })
    const recent = entries.filter(e => e.state === 'acknowledged')
      .sort((a, b) => (b.acknowledgedAt ?? 0) - (a.acknowledgedAt ?? 0))
      .slice(0, RECENT_CAP).flatMap(e => {
        const meta = sessions[e.key]
        return meta ? [{ ...meta, title: meta.historyTitle || meta.title }] : []
      })
    this.writing = this.writing.then(async () => {
      if (this.degraded) return
      if (utf8Bytes(JSON.stringify(shape)) > MAX_BYTES) throw Error('ledger capacity')
      await this.storage.set(LEDGER_KEY, shape)
      const cache = { v: 1, sessions: recentOf({ sessions: recent }) }
      if (utf8Bytes(JSON.stringify(cache)) <= MAX_BYTES) await this.storage.set(LEDGER_RECENT_KEY, cache).catch(() => {})
    }).catch(() => {
      this.degraded = true
      this.onDegraded()
    })
    return this.writing
  }

  scheduleSave(save: () => Promise<void>): void {
    if (this.degraded || this.timer !== undefined) return
    this.timer = setTimeout(() => { void save() }, THROTTLE_MS)
  }

  flush(save: () => Promise<void>): Promise<void> {
    return this.timer !== undefined ? save() : this.writing
  }
}
