/** Attention Ledger: pure state machine over LedgerEntry records (SPEC 4). */
import type { LedgerEntry, Outcome, ReadBy } from './model'

export type LiveState = 'working' | 'blocked' | 'waiting' | 'done'
export type LiveOutcome =
  | 'success'
  | 'failure'
  | 'cancellation'
  | 'superseded'
  | 'interruption'
  | 'unconfirmed'

export interface AgentStatusEvent {
  workspaceListId: string
  sessionId?: string | null
  terminalId?: string | null
  paneKey: string
  state: LiveState
  receivedAt: number
  outcome?: LiveOutcome | null
  stateStartedAt?: number
}

export interface LiveAgent {
  terminalId?: string | null
  sessionId?: string | null
  paneKey?: string | null
  state: LiveState
  stateStartedAt?: number
}

export interface WorkspaceStatus {
  state?: 'working' | 'permission' | 'done' | 'active' | 'inactive'
  unread?: boolean
  terminalCount?: number
  lastActivityAt?: number | null
}

export interface UndoSnapshot {
  items: { key: string; finishedAt: number }[]
  expiresAt: number
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

export function entryKeyFor(ev: Pick<LiveAgent, 'sessionId' | 'terminalId' | 'paneKey'>): string | null {
  if (ev.sessionId) return `s:${ev.sessionId}`
  if (ev.terminalId) return `t:${ev.terminalId}`
  if (ev.paneKey) return `p:${ev.paneKey}`
  return null
}

function normalizeOutcome(raw: LiveOutcome | null | undefined): Outcome {
  return raw === 'success' || raw === 'failure' ? raw : 'unconfirmed'
}

const IGNORED_OUTCOMES: ReadonlySet<string> = new Set(['cancellation', 'superseded', 'interruption'])

export class Ledger {
  private entries = new Map<string, LedgerEntry>()
  undoSnapshot: UndoSnapshot | null = null

  static fromEntries(entries: Iterable<LedgerEntry>): Ledger {
    const ledger = new Ledger()
    for (const entry of entries) ledger.entries.set(entry.key, { ...entry })
    return ledger
  }

  get size(): number {
    return this.entries.size
  }

  get(key: string): LedgerEntry | undefined {
    return this.entries.get(key)
  }

  all(): LedgerEntry[] {
    return [...this.entries.values()].map((entry) => ({ ...entry }))
  }

  /** Session-level entries of a workspace (everything except the w: fallback). */
  sessionEntries(workspaceListId: string): LedgerEntry[] {
    return [...this.entries.values()].filter(
      (entry) => entry.workspaceListId === workspaceListId && entry.key !== `w:${workspaceListId}`
    )
  }

  /** Move workspace-scoped identities as well as the entries they own. */
  rekeyWorkspace(from: string, to: string): void {
    if (from === to) return
    for (const e of this.entries.values()) if (e.workspaceListId === from) e.workspaceListId = to
    const old = this.entries.get(`w:${from}`)
    if (old) {
      this.entries.delete(old.key)
      const key = `w:${to}`
      for (const item of this.undoSnapshot?.items ?? []) if (item.key === old.key) item.key = key
      const current = this.entries.get(key)
      old.key = key
      if (!current) this.entries.set(key, old)
      else this.mergeAttention(current, old)
    }
    this.promoteWorkspace(to, Date.now())
  }

  private mergeAttention(into: LedgerEntry, from: LedgerEntry) {
    into.firstSeenAt = Math.min(into.firstSeenAt, from.firstSeenAt)
    if (from.state === 'needs_you' && into.state !== 'needs_you') {
      this.stashPrior(into, into.firstSeenAt)
      into.state = 'needs_you'
      into.stateStartedAt = from.stateStartedAt ?? from.firstSeenAt
      into.acknowledgedAt = into.readBy = undefined
      if (into.key.startsWith('w:')) into.reason = from.reason
    }
    const pending = from.state === 'finished_unseen'
      ? { outcome: from.outcome ?? 'unconfirmed', finishedAt: from.finishedAt ?? from.firstSeenAt }
      : from.priorUnseen
    if (!pending) return
    if (into.state === 'needs_you' || into.state === 'running') into.priorUnseen ??= pending
    else if (into.state === 'acknowledged' || pending.finishedAt > (into.finishedAt ?? 0)) {
      this.finish(into, pending.outcome, pending.finishedAt)
    }
  }

  /** Upgrade a temporary identity without creating a second attention item. */
  private resolve(agent: LiveAgent, workspaceListId: string, now: number, promote: boolean): LedgerEntry | null {
    const key = entryKeyFor(agent)
    if (!key) return null
    let entry = this.entries.get(key)
    if (!entry && !agent.sessionId) {
      const matches = this.sessionEntries(workspaceListId).filter(e => agent.terminalId
        ? e.terminalId === agent.terminalId && !!e.sessionId
        : e.paneKey === agent.paneKey)
      if (matches.length === 1) entry = matches[0]
    }
    if (!entry) {
      const weak = [agent.terminalId && `t:${agent.terminalId}`, agent.paneKey && `p:${agent.paneKey}`,
        promote && `w:${workspaceListId}`]
      for (const id of weak) {
        const old = id && this.entries.get(id)
        if (!old || old.workspaceListId !== workspaceListId) continue
        this.entries.delete(old.key)
        for (const item of this.undoSnapshot?.items ?? []) if (item.key === old.key) item.key = key
        // A workspace permission timestamp is not a session start time.
        if (old.reason === 'permission' && old.state === 'needs_you') old.stateStartedAt = undefined
        old.key = key
        old.reason = undefined
        entry = old
        break
      }
      entry ??= { key, kind: 'agent', workspaceListId, state: 'running', firstSeenAt: now }
      this.entries.set(key, entry)
    }
    entry.workspaceListId = workspaceListId
    if (agent.sessionId) entry.sessionId = agent.sessionId
    if (agent.terminalId) {
      for (const other of this.entries.values()) {
        if (other !== entry && other.terminalId === agent.terminalId) delete other.terminalId
      }
      entry.terminalId = agent.terminalId
    } else if (agent.terminalId === null) delete entry.terminalId
    if (agent.paneKey) entry.paneKey = agent.paneKey
    return entry
  }

  private active(entry: LedgerEntry, state: LiveState, startedAt: number): void {
    this.stashPrior(entry, startedAt)
    entry.state = state === 'working' ? 'running' : 'needs_you'
    entry.stateStartedAt = startedAt
    entry.finishedAt = entry.outcome = entry.acknowledgedAt = entry.readBy = undefined
  }

  /** Keep the never-seen finished result so a swallow/re-run cannot eat it (SPEC 4.3). */
  private stashPrior(entry: LedgerEntry, now: number): void {
    if (entry.state !== 'finished_unseen') return
    entry.priorUnseen = {
      outcome: entry.outcome ?? 'unconfirmed',
      finishedAt: entry.finishedAt ?? entry.stateStartedAt ?? now
    }
    entry.outcome = undefined
    entry.finishedAt = undefined
    entry.acknowledgedAt = undefined
    entry.readBy = undefined
  }

  private acknowledge(entry: LedgerEntry, now: number, readBy: ReadBy): void {
    entry.state = 'acknowledged'
    entry.acknowledgedAt = now
    entry.readBy = readBy
    entry.priorUnseen = undefined
  }

  private finish(entry: LedgerEntry, outcome: Outcome, finishedAt: number): void {
    entry.state = 'finished_unseen'
    entry.outcome = outcome
    entry.finishedAt = finishedAt
    entry.acknowledgedAt = undefined
    entry.readBy = undefined
    entry.priorUnseen = undefined
  }

  private restorePrior(entry: LedgerEntry): void {
    const prior = entry.priorUnseen
    if (!prior) return
    entry.state = 'finished_unseen'
    entry.outcome = prior.outcome
    entry.finishedAt = prior.finishedAt
    entry.acknowledgedAt = undefined
    entry.readBy = undefined
    entry.priorUnseen = undefined
  }

  /** `agent.status.changed` (SPEC 4.3). Done always lands in finished_unseen, focus or not. */
  applyAgentStatus(ev: AgentStatusEvent, now: number): LedgerEntry | null {
    const entry = this.resolve(ev, ev.workspaceListId, now, true)
    if (!entry) return null
    entry.lastActivityAt = now
    const unchanged = (ev.state === 'working' && entry.state === 'running') ||
      ((ev.state === 'waiting' || ev.state === 'blocked') && entry.state === 'needs_you')
    const startedAt = ev.stateStartedAt ?? (unchanged ? entry.stateStartedAt : undefined) ?? ev.receivedAt
    if (ev.state !== 'done') {
      this.active(entry, ev.state, startedAt)
    } else {
      const raw = ev.outcome ?? 'unconfirmed'
      if (IGNORED_OUTCOMES.has(raw)) {
        if (entry.priorUnseen) this.restorePrior(entry)
        else this.acknowledge(entry, startedAt, 'auto') // no new unseen result
      } else {
        this.finish(entry, normalizeOutcome(raw), startedAt)
      }
    }

    this.promoteWorkspace(ev.workspaceListId, now)
    return entry
  }

  /**
   * `agents.list` hydration/reconciliation: live state wins; a `done` with no prior record is
   * `unconfirmed`. With `demoteMissing`, ledger `running` entries whose agent vanished become
   * `finished_unseen` + `unconfirmed` (SPEC 4.3); needs_you is never silently dropped.
   */
  applyAgentList(
    workspaceListId: string,
    agents: readonly LiveAgent[],
    now: number,
    opts?: { demoteMissing?: boolean }
  ): number {
    const seen = new Set<string>()
    for (const agent of agents) {
      const key = entryKeyFor(agent)
      if (!key) continue
      const entry = this.resolve(agent, workspaceListId, now, agents.length === 1)
      if (!entry) continue
      seen.add(entry.key)
      const startedAt = agent.stateStartedAt ?? now
      // A list has no outcome: never replace a richer event or a read of the same result.
      const known = Math.max(entry.finishedAt ?? 0, entry.acknowledgedAt ?? 0, entry.stateStartedAt ?? 0)
      if (agent.stateStartedAt != null && startedAt < known && entry.state !== 'running' && agent.state === 'done') continue
      if (entry.state === 'acknowledged' && (agent.stateStartedAt == null || startedAt <= known)) continue
      if (agent.state !== 'done') {
        // A list snapshot does not count as an activity event.
        if (startedAt > (entry.lastActivityAt ?? 0)) delete entry.lastActivityAt
        this.active(entry, agent.state, startedAt)
      } else if (entry.state !== 'finished_unseen' || (agent.stateStartedAt != null && startedAt > known)) {
        this.finish(entry, 'unconfirmed', startedAt)
      }
    }

    if (opts?.demoteMissing) {
      // The list is authoritative for this workspace only when no newer event raced it.
      for (const entry of this.entries.values()) {
        if (entry.workspaceListId !== workspaceListId || seen.has(entry.key)) continue
        delete entry.terminalId
        if (entry.state === 'running') {
          this.finish(entry, entry.outcome ?? 'unconfirmed', entry.finishedAt ?? now)
        }
      }
    }

    if (agents.length > 0) this.promoteWorkspace(workspaceListId, now)
    return seen.size
  }

  /**
   * w: promotion (SPEC 4.2): one session entry migrates the fallback's state/outcome/finishedAt/
   * firstSeenAt (live values win), then the w: entry is always deleted once session entries exist.
   */
  promoteWorkspace(workspaceListId: string, now: number): boolean {
    const wKey = `w:${workspaceListId}`
    const wEntry = this.entries.get(wKey)
    if (!wEntry) return false
    const sessions = this.sessionEntries(workspaceListId)
    if (sessions.length === 0) return false

    if (sessions.length === 1) {
      const s = sessions[0]
      this.mergeAttention(s, wEntry)
      s.firstSeenAt = Math.min(s.firstSeenAt, wEntry.firstSeenAt)
      if (s.state === 'finished_unseen') {
        if (!s.outcome) s.outcome = wEntry.outcome ?? 'unconfirmed'
        if (!s.finishedAt) s.finishedAt = wEntry.finishedAt ?? wEntry.stateStartedAt ?? wEntry.firstSeenAt
      } else if (s.state === 'needs_you' || s.state === 'running') {
        s.stateStartedAt = Math.min(s.stateStartedAt ?? now, wEntry.stateStartedAt ?? wEntry.firstSeenAt)
      }
    }
    this.entries.delete(wKey)
    return true
  }

  /**
   * workspace.list reconciliation fallbacks (SPEC 4.3/4.4): w: entries are only created while a
   * workspace has no session-level entry at all — once sessions are known the fallback would be a
   * hidden ghost card anyway.
   */
  ensureFallback(workspaceListId: string, status: WorkspaceStatus, now: number): LedgerEntry | null {
    const wKey = `w:${workspaceListId}`
    const sessions = this.sessionEntries(workspaceListId)
    const existing = this.entries.get(wKey)

    if (status.state === 'permission' && !sessions.some((e) => e.state === 'needs_you')) {
      if (existing) {
        if (existing.state === 'acknowledged' && (status.lastActivityAt ?? 0) <= (existing.acknowledgedAt ?? 0)) return existing
        if (existing.state !== 'needs_you') {
          this.stashPrior(existing, now)
          existing.state = 'needs_you'
          existing.reason = 'permission'
          existing.stateStartedAt = now
        }
      } else if (sessions.length === 0) {
        const entry: LedgerEntry = {
          key: wKey,
          kind: 'agent',
          workspaceListId,
          state: 'needs_you',
          reason: 'permission',
          firstSeenAt: now,
          stateStartedAt: now
        }
        this.entries.set(wKey, entry)
        return entry
      }
    }

    if (status.unread && existing?.state === 'acknowledged' &&
        (status.lastActivityAt ?? 0) > (existing.acknowledgedAt ?? 0)) {
      this.finish(existing, 'unconfirmed', status.lastActivityAt ?? now)
      existing.reason = 'unread'
    }
    if (status.unread && sessions.length === 0 && !existing) {
      const entry: LedgerEntry = {
        key: wKey,
        kind: 'agent',
        workspaceListId,
        state: 'finished_unseen',
        outcome: 'unconfirmed',
        reason: 'unread',
        firstSeenAt: now,
        finishedAt: status.lastActivityAt ?? now
      }
      this.entries.set(wKey, entry)
      return entry
    }
    return this.entries.get(wKey) ?? null
  }

  markRead(key: string, now: number, readBy: ReadBy = 'user'): boolean {
    const entry = this.entries.get(key)
    if (!entry || (entry.state !== 'finished_unseen' && entry.state !== 'needs_you')) return false
    this.acknowledge(entry, now, readBy)
    return true
  }

  /** All finished_unseen → acknowledged, with one-level 60s undo snapshot (SPEC 4.3). */
  markAllRead(now: number, include: (e: LedgerEntry) => boolean = () => true): { count: number; items: { key: string; finishedAt: number }[] } {
    const items: { key: string; finishedAt: number }[] = []
    for (const entry of this.entries.values()) {
      if (entry.state !== 'finished_unseen' || !include(entry)) continue
      items.push({ key: entry.key, finishedAt: entry.finishedAt ?? 0 })
      this.acknowledge(entry, now, 'user')
    }
    if (items.length) this.undoSnapshot = { items, expiresAt: now + 60_000 }
    return { count: items.length, items }
  }

  /** Only entries still acknowledged with a matching finishedAt roll back (SPEC 4.3). */
  undoMarkAll(now: number): number {
    const snap = this.undoSnapshot
    this.undoSnapshot = null
    if (!snap || now >= snap.expiresAt) return 0
    let restored = 0
    for (const item of snap.items) {
      const entry = this.entries.get(item.key)
      if (entry && entry.state === 'acknowledged' && (entry.finishedAt ?? 0) === item.finishedAt) {
        entry.state = 'finished_unseen'
        entry.acknowledgedAt = undefined
        entry.readBy = undefined
        restored++
      }
    }
    return restored
  }

  canUndoMarkAll(now: number): boolean {
    return this.undoSnapshot !== null && now < this.undoSnapshot.expiresAt
  }

  remove(key: string): boolean {
    return this.entries.delete(key)
  }

  removeWorkspace(workspaceListId: string): number {
    let removed = 0
    for (const [key, entry] of this.entries) {
      if (entry.workspaceListId === workspaceListId) {
        this.entries.delete(key)
        removed++
      }
    }
    return removed
  }

  /** 7-day expiry of acknowledged entries; callers must skip it when listing is truncated. */
  pruneExpired(now: number, maxAgeMs: number = SEVEN_DAYS_MS): number {
    let removed = 0
    for (const [key, entry] of this.entries) {
      if (entry.state !== 'acknowledged') continue
      const at = entry.acknowledgedAt ?? entry.finishedAt ?? entry.firstSeenAt
      if (at < now - maxAgeMs) {
        this.entries.delete(key)
        removed++
      }
    }
    return removed
  }
}
