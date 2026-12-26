import type { ActivityStream, Cursor, SyncResult, TraceDelta, TraceSnapshot } from '../core/model'

const encoder = new TextEncoder()
export function bytes(value: unknown): number { return encoder.encode(JSON.stringify(value)).length }
export const POST_LIMIT = 64 * 1024, SYNC_LIMIT = 512 * 1024, OBJECT_LIMIT = 8000

export function objects(value: unknown): number {
  if (!value || typeof value !== 'object') return 0
  let total = 1
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) total += objects(value[i])
  } else {
    for (const v of Object.values(value)) total += objects(v)
  }
  return total
}

// Copy the newest rows first, charging for containers, objects, and JSON separators.
export function fitStreams(streams: ActivityStream[], limit: number, count = Infinity, objLimit = Infinity): ActivityStream[] {
  const result: ActivityStream[] = []
  const pending: { stream: ActivityStream; target: ActivityStream; index: number }[] = []
  let room = limit - 2, objRoom = objLimit - 1
  for (const stream of streams) {
    const target = { ...stream, rows: [] }
    const size = bytes(target) + 1, objCost = objects(target)
    if (size > room || objCost > objRoom) continue
    room -= size; objRoom -= objCost
    result.push(target)
    stream.rows.forEach((_, index) => pending.push({ stream, target, index }))
  }
  pending.sort((a,b) => b.stream.rows[b.index].start - a.stream.rows[a.index].start || b.index - a.index)
  for (const { stream, target, index } of pending) {
    if (count <= 0 || room <= 0 || objRoom <= 0) break
    const row = stream.rows[index], size = bytes(row) + 1, objCost = objects(row)
    if (size > room || objCost > objRoom) continue
    room -= size; count--; objRoom -= objCost
    target.rows.push(row)
  }
  for (const stream of result) stream.rows.reverse()
  return result
}

function delta(old: TraceSnapshot, current: TraceSnapshot): TraceDelta {
  const { streams, ...meta } = current
  const previous = new Map(old.streams.map(s => [s.key, s]))
  const changed: TraceDelta['changed'] = []
  for (const stream of streams) {
    const prior = previous.get(stream.key)
    if (!prior) { changed.push(stream); continue }
    if (JSON.stringify(stream) === JSON.stringify(prior)) continue
    // Once a stream is long, one completed call should not force a full pull.
    const existing = new Map(prior.rows.map(row => [row.id, row]))
    const updates = stream.rows.filter(row => JSON.stringify(row) !== JSON.stringify(existing.get(row.id)))
    if (updates.length * 2 < stream.rows.length) {
      changed.push({ ...stream, rows: updates, rowOrder: stream.rows.map(row => row.id) })
    } else changed.push(stream)
  }
  return { ...meta, base: old.revision, order: streams.map(s => s.key), changed }
}
export class TraceSync {
  readonly epoch = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  private history: TraceDelta[] = []
  private published?: TraceSnapshot
  private timer?: ReturnType<typeof setTimeout>
  private dirty = true
  private current?: TraceSnapshot
  private revision = 0
  constructor(private read: () => Omit<TraceSnapshot, keyof Cursor>, private post: (cursor: Cursor, delta?: TraceDelta) => void) {}
  mark() {
    this.dirty = true
    this.timer ??= setTimeout(() => this.flush(), 100)
  }
  forget() {
    this.current = this.published = undefined
    this.history = []
    this.mark()
  }
  private commit() {
    if (!this.dirty && this.current) return this.current
    const prev = this.current
    const next = JSON.parse(JSON.stringify({ ...this.read(), epoch: this.epoch, revision: ++this.revision })) as TraceSnapshot
    if (bytes({ snapshot: next }) > SYNC_LIMIT || objects({ snapshot: next }) > OBJECT_LIMIT) {
      next.health = { ...next.health, truncated: true }
      const shell = { ...next, streams: [] }
      next.streams = fitStreams(next.streams, SYNC_LIMIT - bytes({ snapshot: shell }), Infinity, OBJECT_LIMIT - objects({ snapshot: shell }))
    }
    if (prev) {
      const change = delta(prev, next)
      if (bytes(change) > POST_LIMIT) this.history = []
      else { this.history.push(change); if (this.history.length > 16) this.history.shift() }
    }
    this.dirty = false
    this.current = next
    return next
  }
  sync(cursor: Partial<Cursor> = {}): SyncResult {
    const snapshot = this.commit()
    if (cursor.epoch === snapshot.epoch) {
      if (cursor.revision === snapshot.revision) return { deltas: [] }
      const index = this.history.findIndex(d => d.base === cursor.revision)
      if (index >= 0) {
        const deltas = this.history.slice(index)
        if (bytes({ deltas }) <= SYNC_LIMIT && objects({ deltas }) <= OBJECT_LIMIT) return { deltas }
      }
    }
    return { snapshot }
  }
  flush() {
    this.stop()
    const next = this.commit(), { epoch, revision } = next
    const prev = this.published ?? { ...next, streams: [], revision: 0 }
    if (prev.revision === revision) return
    const change = delta(prev, next)
    this.published = next
    this.post({ epoch, revision }, bytes(change) <= POST_LIMIT && objects(change) <= OBJECT_LIMIT ? change : undefined)
  }
  stop() { clearTimeout(this.timer); this.timer = undefined }
}
