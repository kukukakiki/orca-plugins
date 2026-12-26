// Two circular FIFOs share one capacity. Sequence numbers preserve cross-lane order.
class Ring<T> {
  private items: (T | undefined)[]
  private head = 0
  size = 0
  constructor(capacity: number) { this.items = new Array(capacity) }
  first() { return this.items[this.head] }
  push(item: T) { this.items[(this.head + this.size++) % this.items.length] = item }
  shift(): T {
    const item = this.items[this.head]!
    this.items[this.head] = undefined
    this.head = (this.head + 1) % this.items.length
    this.size--
    return item
  }
}
type Entry<T> = { seq: number; event: T }
export class Collector<T> {
  private normal: Ring<Entry<T>>
  private priority: Ring<Entry<T>>
  private seq = 0
  private pending?: Promise<void>
  private finish?: () => void
  droppedEvents = 0
  constructor(private consume: (event: T) => void, private capacity = 1024, private ready = Promise.resolve()) {
    this.normal = new Ring(capacity); this.priority = new Ring(capacity)
  }
  push(event: T, important = false): void {
    if (this.normal.size + this.priority.size === this.capacity) {
      this.droppedEvents++
      if (this.normal.size) this.normal.shift()
      else if (important) this.priority.shift()
      else return
    }
    const lane = important ? this.priority : this.normal
    lane.push({ event, seq: ++this.seq })
    if (!this.pending) {
      this.pending = new Promise(resolve => { this.finish = resolve })
      void this.ready.then(() => setTimeout(() => this.drain(), 0))
    }
  }
  private drain() {
    const until = Date.now() + 6
    for (let i = 0; i < 32 && (this.normal.size || this.priority.size); ++i) {
      const lane = (this.normal.first()?.seq ?? Infinity) < (this.priority.first()?.seq ?? Infinity) ? this.normal : this.priority
      const entry = lane.shift()
      try { this.consume(entry.event) } catch { this.droppedEvents++ }
      if (Date.now() >= until) break
    }
    if (this.normal.size || this.priority.size) setTimeout(() => this.drain(), 0)
    else { this.pending = undefined; this.finish?.() }
  }
  idle(): Promise<void> { return this.pending ?? Promise.resolve() }
}
