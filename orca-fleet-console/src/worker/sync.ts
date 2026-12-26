/**
 * Worker → panel push coalescing (SPEC 5/6.3): 150ms merge window, and payloads over
 * 200 KiB degrade to a `console.invalidate` hint so the panel pulls with `console.sync`.
 */
import type { ConsoleSnapshot, ConsoleCounts } from '../core/model'

export const MERGE_WINDOW_MS = 150
export const MAX_PUSH_BYTES = 200 * 1024

export interface SyncPoster {
  update(snapshot: ConsoleSnapshot): void
  invalidate(payload: { epoch: string; revision: number; counts: ConsoleCounts }): void
}

export class SnapshotSync {
  private timer: ReturnType<typeof setTimeout> | null = null
  private pending: ConsoleSnapshot | null = null

  constructor(private poster: SyncPoster) {}

  /** Coalesce: only the newest snapshot in a window is sent. */
  schedule(snapshot: ConsoleSnapshot): void {
    this.pending = snapshot
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush()
    }, MERGE_WINDOW_MS)
  }

  flush(): void {
    const snapshot = this.pending
    this.pending = null
    if (!snapshot) return
    const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).length
    if (bytes > MAX_PUSH_BYTES) {
      this.poster.invalidate({ epoch: snapshot.epoch, revision: snapshot.revision, counts: snapshot.counts })
    } else {
      this.poster.update(snapshot)
    }
  }

  /** Send the newest snapshot immediately (used after user actions). */
  flushNow(snapshot: ConsoleSnapshot): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.pending = snapshot
    this.flush()
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.pending = null
  }
}
