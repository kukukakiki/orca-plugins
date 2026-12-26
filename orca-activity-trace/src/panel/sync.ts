import type { Cursor, SyncResult, TraceDelta, TraceSnapshot } from '../core/model'

export function applyDelta(snapshot: TraceSnapshot | undefined, delta: TraceDelta): TraceSnapshot | undefined {
  if (!snapshot || snapshot.epoch !== delta.epoch) return undefined
  if (delta.revision <= snapshot.revision) return snapshot
  if (delta.base !== snapshot.revision) return undefined
  const { changed, order, base, ...meta } = delta
  const byKey = new Map(snapshot.streams.map(s => [s.key, s]))
  for (const { rowOrder, ...stream } of changed) {
    if (rowOrder) {
      const rows = new Map(byKey.get(stream.key)?.rows.map(row => [row.id, row]))
      for (const row of stream.rows) rows.set(row.id, row)
      if (rowOrder.some(id => !rows.has(id))) return undefined
      stream.rows = rowOrder.map(id => rows.get(id)!)
    }
    byKey.set(stream.key, stream)
  }
  if (order.some(key => !byKey.has(key))) return undefined
  return { ...meta, streams: order.map(key => byKey.get(key)!) }
}

// The first pull and all subsequent repairs share one buffer. Never let a delayed
// response replace a newer post; a discontinuity is repaired from the last cursor.
export class PanelSync {
  private current?: TraceSnapshot
  private queue: TraceDelta[] = []
  private pulling = false
  private again = false
  private failures = 0
  private retryTimer?: ReturnType<typeof setTimeout>
  constructor(private request: (cursor: Partial<Cursor>) => Promise<SyncResult>, private display: (s: TraceSnapshot) => void,
    private failed: () => void) {}
  private clearRetry() {
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = undefined }
  }
  delta(d: TraceDelta) {
    if (this.pulling) {
      if (this.queue.length >= 32) { this.queue = []; this.again = true }
      this.queue.push(d)
      return
    }
    const next = applyDelta(this.current, d)
    if (!next) { void this.pull(); return }
    this.failures = 0
    this.clearRetry()
    if (next !== this.current) { this.current = next; this.display(next) }
  }
  async pull() {
    if (this.pulling) { this.again = true; return }
    this.clearRetry()
    this.pulling = true
    let full = false
    try {
      do {
        this.again = false
        const result = await this.request(this.current && !full ? { epoch: this.current.epoch, revision: this.current.revision } : {})
        let next = 'snapshot' in result ? result.snapshot : this.current
        if ('deltas' in result) for (const d of result.deltas) next = applyDelta(next, d)
        full = !next
        if (next) {
          for (const d of this.queue) {
            const merged = applyDelta(next, d)
            if (!merged) { this.again = true; break }
            next = merged
          }
          this.failures = 0
          this.current = next
          this.display(next)
        }
        this.queue = []
      } while (this.again || full)
    } catch {
      this.queue = []
      this.failures++
      if (this.failures >= 2) this.failed()
      const delay = this.failures === 1 ? 450 : 1500
      this.retryTimer = setTimeout(() => { this.retryTimer = undefined; void this.pull() }, delay)
      ;(this.retryTimer as { unref?: () => void }).unref?.()
    } finally { this.pulling = false }
  }
}
