import { Buffer } from 'node:buffer'
import { constants, lstatSync, promises as fs } from 'node:fs'
import { dirname } from 'node:path'

const BLOCK = 64 * 1024, MAX_LINE = 512 * 1024, POLL_BYTES = 2 * 1024 * 1024

// The configured base is the trust boundary. Recheck even cached paths: a
// workspace directory can be replaced with a symlink between two polls.
export function directory(base: string, path: string): boolean {
  if (path !== base && (path === dirname(path) || !directory(base, dirname(path)))) return false
  try {
    const stat = lstatSync(path)
    return !stat.isSymbolicLink() && stat.isDirectory()
  } catch { return false }
}
function regularFile(base: string, path: string) {
  if (!directory(base, dirname(path))) return
  const stat = lstatSync(path)
  if (stat.isFile() && !stat.isSymbolicLink()) return stat
}

// Keep bytes, not decoded strings, until the newline arrives. The offset of
// the first byte of each record also gives records without IDs a replay key.
export class JsonlTail {
  private identity = ''
  private offset = 0
  private lineStart = 0
  private parts: Uint8Array[] = []
  private anchor = new Uint8Array(0)
  private modified = 0

  async read(base: string, path: string, active: () => boolean, reset: () => void,
    line: (value: unknown, offset: number) => void) {
    if (!active()) return false
    const expected = regularFile(base, path)
    if (!expected) return false
    const key = `${path}:${expected.dev}:${expected.ino}`
    if (key === this.identity && this.offset === expected.size && this.modified === expected.mtimeMs) return true
    const file = await fs.open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    try {
      const stat = await file.stat()
      if (!active() || !stat.isFile() || stat.dev !== expected.dev || stat.ino !== expected.ino) return false
      let rotated = this.identity !== key || stat.size < this.offset
      // copytruncate may already have grown past the old cursor by this poll.
      if (!rotated && this.anchor.length && (stat.size > this.offset || this.modified !== stat.mtimeMs)) {
        const check = Buffer.alloc(this.anchor.length)
        await file.read(check, 0, check.length, this.offset - check.length)
        rotated = !check.equals(this.anchor)
      }
      if (!active()) return false
      if (rotated) {
        this.identity = key
        this.offset = this.lineStart = 0
        this.parts = []
        this.anchor = new Uint8Array(0)
        reset()
      }
      this.modified = stat.mtimeMs
      const end = Math.min(stat.size, this.offset + POLL_BYTES)
      if (this.offset >= end) return true
      const buffer = Buffer.alloc(BLOCK)
      while (active() && this.offset < end) {
        const { bytesRead } = await file.read(buffer, 0, Math.min(BLOCK, end - this.offset), this.offset)
        if (!active() || !bytesRead) break
        const block = buffer.subarray(0, bytesRead)
        let from = 0
        while (from < bytesRead) {
          const nl = block.indexOf(10, from), to = nl < 0 ? bytesRead : nl
          if (this.offset + to - this.lineStart > MAX_LINE) this.parts = []
          else if (nl < 0) this.parts.push(Buffer.from(block.subarray(from)))
          else {
            const last = block.subarray(from, to)
            const raw = this.parts.length ? Buffer.concat([...this.parts, last]) : last
            let value: unknown
            try { value = JSON.parse(raw.toString('utf8')) } catch { /* malformed record */ }
            if (value != null) line(value, this.lineStart)
          }
          if (nl < 0) break
          this.parts = []
          from = nl + 1
          this.lineStart = this.offset + from
        }
        this.offset += bytesRead
        this.anchor = Buffer.from(block.subarray(-64))
      }
      return true
    } finally { await file.close() }
  }
}
