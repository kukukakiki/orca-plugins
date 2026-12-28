import { classifyOutcome, describeTool, mask, type Diff } from '../core/classify'
import { live, waiting, type Activity, type ActivityDetail, type SavedStream, type AgentState, type TraceContext } from '../core/model'
import { createHash } from 'node:crypto'
import type { TranscriptEvent } from './transcript/parse'

// Keep the join key across checkpoint recovery without persisting host call IDs.
function fingerprint(id: string) { return createHash('sha256').update(id).digest('hex') }

export type HookCall = { tool: string; agent: string; callId?: string; input: unknown; output?: unknown }
type Slot = {
  row: Activity
  callHash?: string
  sourceTurn?: string
  order?: number
  confirmed?: boolean
  before: boolean
  after: boolean
  detail: ActivityDetail
  pending?: Diff
}
function cleanTitle(value?: string | null) {
  const s = value ? mask(value).replace(/\s+/g, ' ').trim().slice(0, 80) : ''
  return s || undefined
}
type Stream = { ctx: TraceContext; agent: string; model?: string; title?: string; promptTitle?: string; archived?: boolean; state: AgentState; since: number; statusAt: number; slots: Slot[]; boundary: boolean }

// Identical timestamps are common within one response. Keep the original
// block order even after GENERIC timestamps move parallel calls around.
function chronological(a: Slot, b: Slot) {
  return a.row.start - b.row.start || (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER)
}

export class TraceStore {
  private streams = new Map<string, Stream>()
  private serial = 0
  private size = 0
  private prefix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  private ensure(ctx: TraceContext, at: number): Stream {
    let s = this.streams.get(ctx.key)
    if (!s) {
      s = { ctx, agent: '', state: 'unknown', since: at, statusAt: 0, slots: [], boundary: true }
      this.streams.set(ctx.key, s)
    }
    s.ctx = ctx
    if (ctx.remoteStatusOnly) { this.size -= s.slots.length; s.slots = [] }
    return s
  }
  rekey(from: string, to: string) {
    const src = this.streams.get(from), target = this.streams.get(to)
    if (!src || from === to) return
    this.streams.delete(from)
    src.ctx.key = to
    if (!target) { this.streams.set(to, src); return }
    for (const slot of src.slots) {
      const prior = slot.callHash && target.slots.find(x => x.callHash === slot.callHash)
      if (!prior) { target.slots.push(slot); continue }
      // A terminal hook can be linked to an already replayed session later.
      this.size--
      const result = prior.confirmed || (!slot.after && prior.after) ? prior : slot
      const row = { ...result.row, id: slot.row.id, start: slot.row.start, turn: slot.row.turn }
      if (row.end != null) row.end = Math.max(row.start, row.end)
      Object.assign(prior, { row, before: prior.before || slot.before, after: prior.after || slot.after,
        detail: { ...slot.detail, ...prior.detail }, pending: prior.pending ?? slot.pending })
    }
    target.agent ||= src.agent
    target.model ||= src.model
    target.title ||= src.title
    target.promptTitle ||= src.promptTitle
    if (!src.archived) target.archived = false
    target.slots.sort(chronological)
    if (src.since > target.since) Object.assign(target, { state: src.state, since: src.since, boundary: src.boundary })
    target.statusAt = Math.max(src.statusAt, target.statusAt)
    this.trim(target)
  }
  prompt(ctx: TraceContext) {
    const s = this.streams.get(ctx.key)
    if (s) { s.boundary = true; s.archived = false } // materialize only on a new call; no empty turns
  }
  retire(key: string) {
    const s = this.streams.get(key)
    if (!s) return
    this.status(s.ctx, 'done', Date.now())
    s.ctx = { ...s.ctx, terminalId: null, paneKey: null }
    // A reused terminal key must never expose the old workspace's history.
    if (!s.ctx.sessionId) {
      this.streams.delete(key)
      s.ctx.key = `retired:${++this.serial}:${key}`
      this.streams.set(s.ctx.key, s)
    }
  }
  status(ctx: TraceContext, state: AgentState, at: number, agent?: string | null, fromList = false, title?: string | null): boolean {
    const s = this.ensure(ctx, at)
    let flipped = false
    if ((fromList || state === 'working' || waiting(state)) && s.archived) {
      s.archived = false
      flipped = true
    }
    if (agent) s.agent = mask(agent).slice(0, 64)
    const normalized = cleanTitle(title)
    if (normalized) s.title = normalized
    // A hook's local arrival time is not a status timestamp. A delayed status
    // event is authoritative, but a stale agents.list poll must not undo a hook.
    if (at < s.statusAt || (fromList && at < s.since && s.state !== 'unknown')) return flipped
    s.statusAt = at; s.since = at; s.state = state
    if (state === 'done') s.boundary = true
    const open = s.slots.filter(x => live(x.row))
    for (const x of open) {
      if (state === 'done') {
        x.row.status = 'unknown'; x.row.end = Math.max(at, x.row.start)
      } else x.row.status = waiting(state) && x === open.at(-1) ? 'asking' : 'running'
    }
    this.trim(s)
    return flipped
  }
  tool(ctx: TraceContext, phase: 'before' | 'after', e: HookCall, at: number) {
    const s = this.ensure(ctx, at)
    if (phase === 'before') s.archived = false
    if (ctx.remoteStatusOnly) { this.trim(s); return }
    s.agent = mask(e.agent).slice(0, 64)
    const tool = mask(e.tool).slice(0, 96), info = describeTool(tool, e.input, e.output)
    const callHash = e.callId ? fingerprint(e.callId) : undefined
    let slot = callHash ? s.slots.find(x => x.callHash === callHash) : undefined
    if (!slot) {
      // A missing id is not a license to pair with the latest of several open calls.
      const candidates = s.slots.filter(x => (!callHash || !x.callHash) && x.row.tool === tool && !x[phase] &&
        (phase === 'after' ? live(x.row) : !s.boundary && x.after && at - x.row.start < 2000))
      const exact = candidates.filter(x => x.row.summary === info.summary)
      if (exact.length === 1) slot = exact[0]
      else if (candidates.length === 1) slot = candidates[0]
    }
    if (slot?.[phase]) return
    if (!slot && phase === 'after') {
      // A lost after can arrive after done or restart. Without an opaque id,
      // require a single pending summary match; do not pick an arbitrary row.
      const pending = s.slots.filter(x => !x.after && x.row.status === 'unknown' && x.row.tool === tool &&
        (!x.callHash || !callHash) && x.row.summary === info.summary)
      if (pending.length === 1) slot = pending[0]
    }
    if (!slot) {
      const id = `${this.prefix}-${++this.serial}`
      const turn = s.boundary ? id : s.slots.at(-1)?.row.turn ?? id
      if (!waiting(s.state) && s.state !== 'working') { s.state = 'working'; s.since = at }
      s.boundary = false
      const row: Activity = { id, turn, start: at, end: null, tool, look: info.look, summary: info.summary, status: 'running' }
      slot = { row, callHash, before: false, after: false, detail: {} }
      this.insert(s, slot)
    }
    slot[phase] = true; slot.callHash ??= callHash
    const row = slot.row
    if (phase === 'before' || row.summary === tool) row.summary = info.summary
    if (slot.confirmed) delete info.detail.error
    this.enrich(slot, info)
    if (phase === 'after' && !slot.confirmed) {
      row.end = Math.max(at, row.start); row.status = classifyOutcome(e.output)
      if (info.exitCode !== undefined) row.exitCode = info.exitCode
    } else if (phase === 'before' && at < row.start) {
      row.start = at
      s.slots.sort(chronological)
    }
    this.changes(slot)
    if (waiting(s.state)) this.status(ctx, s.state, s.since)
    this.trim(s)
  }
  private insert(s: Stream, slot: Slot) {
    let i = s.slots.length
    while (i && chronological(s.slots[i-1], slot) > 0) i--
    s.slots.splice(i, 0, slot); this.size++
  }
  private enrich(slot: Slot, info: ReturnType<typeof describeTool>) {
    Object.assign(slot.detail, info.detail)
    if (info.diff && (!slot.pending || info.diff.changes.length || !info.diff.uncounted)) slot.pending = info.diff
  }
  private changes({ row, pending }: Slot) {
    if (row.status !== 'completed') { delete row.changes; delete row.uncounted }
    else if (pending) { row.changes = pending.changes; row.uncounted = pending.uncounted }
  }
  sources() {
    return [...this.streams.values()].filter(s => s.ctx.sessionId && !s.ctx.remoteStatusOnly)
      .map(s => ({ ...s.ctx, agent: s.agent, title: s.title, since: s.since }))
  }
  identify(key: string, agent?: string | null, title?: string | null) {
    const s = this.streams.get(key)
    if (!s || s.ctx.remoteStatusOnly) return false
    let changed = false
    if (agent && !s.agent) { s.agent = mask(agent).slice(0, 64); changed = true }
    const normalized = cleanTitle(title)
    if (normalized && normalized !== s.title) { s.title = normalized; changed = true }
    return changed
  }
  local(key: string) { return this.streams.get(key)?.ctx.remoteStatusOnly === false }

  // Replay must not advance the live hook clock, change agent state, or open
  // phantom prompts. Insert by start time, preserving source order for ties.
  transcript(key: string, e: TranscriptEvent): boolean {
    const s = this.streams.get(key)
    if (!s || s.ctx.remoteStatusOnly) return false
    if (e.kind === 'model') {
      if (!e.model || s.model === e.model) return false
      s.model = e.model
      return true
    }
    if (e.kind === 'title') {
      if (s.promptTitle || !e.title) return false
      const normalized = cleanTitle(e.title)
      if (!normalized) return false
      s.promptTitle = normalized
      return true
    }
    const callHash = e.kind === 'think' ? undefined : fingerprint(e.callId)
    let slot = s.slots.find(x => x.row.id === e.id || (callHash && x.callHash === callHash))
    if (e.kind === 'result') {
      if (!slot) return false
      const { row, detail } = slot
      if (e.start !== undefined && e.id === row.id) {
        row.start = e.start
        s.slots.sort(chronological)
      }
      slot.confirmed = true
      row.status = e.status; row.end = Math.max(row.start, e.at)
      if (e.exitCode !== undefined) row.exitCode = e.exitCode
      else if (e.status === 'canceled' || (e.status === 'completed' && row.exitCode)) delete row.exitCode
      if (e.status === 'completed') delete detail.error
      else delete detail.note
      if (e.preview) detail[e.status === 'completed' ? 'note' : 'error'] = e.preview
      this.changes(slot)
    } else {
      const turn = s.slots.find(x => x.sourceTurn === e.turn)?.row.turn ?? e.turn
      if (e.kind === 'think') {
        if (slot) return false
        const row: Activity = { id: e.id, turn, tool: 'Think', look: 'think', summary: e.note.split(/\r?\n/, 1)[0].slice(0,140),
          start: e.at, end: e.at, status: 'completed' }
        this.insert(s, { row, sourceTurn: e.turn, order: e.order, before: true, after: true, detail: { note: e.note } })
      } else {
        const tool = mask(e.tool).slice(0,96), info = describeTool(tool, e.input)
        const id = e.id ?? `${key}:call:${callHash}`
        if (!slot) {
          const row: Activity = { id, turn, tool, look: info.look, summary: info.summary,
            start: e.at, end: null, status: s.state === 'done' ? 'unknown' : waiting(s.state) ? 'asking' : 'running' }
          slot = { row, callHash, order: e.order, before: false, after: false, detail: {} }
          this.insert(s, slot)
        } else if (slot.row.turn !== turn) {
          // Attach earlier thinking to an existing hook turn without renumbering it.
          for (const x of s.slots) if (x.sourceTurn === e.turn && x.row.turn === e.turn) x.row.turn = slot.row.turn
        }
        if (slot.row.id === id && slot.order === undefined) {
          slot.order = e.order
          s.slots.sort(chronological)
        }
        slot.sourceTurn = e.turn
        this.enrich(slot, info)
        this.changes(slot)
      }
    }
    this.trim(s)
    return true
  }
  private trim(s: Stream) {
    while (s.slots.length > 400) { s.slots.shift(); this.size-- }
    while (this.size > 1500) {
      let first: Stream | undefined
      for (const x of this.streams.values()) if (x.slots.length && (!first || x.slots[0].row.start < first.slots[0].row.start)) first = x
      first!.slots.shift(); this.size--
    }
    if (this.streams.size > 1600) for (const [key, x] of this.streams) if (!x.slots.length) { this.streams.delete(key); break }
  }
  reconcile(workspaceId: string, listed: Set<string>, canonical: (id: string | null) => string | null): boolean {
    const target = canonical(workspaceId) ?? workspaceId
    let changed = false
    for (const s of this.streams.values()) {
      if ((canonical(s.ctx.workspaceId) ?? s.ctx.workspaceId) !== target) continue
      const present = listed.has(s.ctx.key) ||
        (!!s.ctx.sessionId && listed.has(s.ctx.sessionId)) ||
        (!!s.ctx.terminalId && listed.has(s.ctx.terminalId))
      if (present) {
        if (s.archived) { s.archived = false; changed = true }
        continue
      }
      if (s.state === 'working' || waiting(s.state) || s.slots.some(x => live(x.row))) continue
      if (!s.archived) { s.archived = true; changed = true }
    }
    return changed
  }
  restore(ctx: TraceContext, stream: SavedStream) {
    const s = this.ensure(ctx, stream.since)
    if (ctx.remoteStatusOnly) return
    s.agent = stream.agent
    if (stream.model) s.model = mask(stream.model).slice(0, 64)
    const normalized = cleanTitle(stream.title)
    if (normalized) s.title = normalized
    if (stream.archived) s.archived = true
    for (const { callHash, ...row } of stream.rows) {
      const pending = row.status === 'unknown' && row.end === null
      this.insert(s, { row, callHash, before: true, after: !pending, detail: {},
        pending: row.changes ? { changes: row.changes, uncounted: row.uncounted ?? 0 } : undefined })
    }
    this.trim(s)
  }
  view(forCheckpoint = false): SavedStream[] {
    return [...this.streams.values()].map(s => {
      const title = forCheckpoint ? s.title : (s.title ?? s.promptTitle)
      return {
        ...s.ctx, agent: s.agent, ...(s.model ? { model: s.model } : {}), ...(title ? { title } : {}), ...(s.archived ? { archived: true } : {}), state: s.state, since: s.since,
        rows: s.ctx.remoteStatusOnly ? [] : s.slots.map(x => forCheckpoint ? { ...x.row, callHash: x.callHash } : { ...x.row })
      }
    }).sort((a,b) => (b.rows.at(-1)?.start ?? b.since) - (a.rows.at(-1)?.start ?? a.since))
  }
  detail(id: string): ActivityDetail | null {
    for (const s of this.streams.values()) {
      const match = s.slots.find(x => x.row.id === id)
      if (match && !s.ctx.remoteStatusOnly) return { ...match.detail }
    }
    return null
  }
  clear() { this.streams.clear(); this.size = 0 }
}
