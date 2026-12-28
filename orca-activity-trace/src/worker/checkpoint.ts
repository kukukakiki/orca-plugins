import type { OrcaWorkerApi } from 'orca/worker'
import { live, type SavedStream, type TraceCheckpoint } from '../core/model'
import { mask } from '../core/classify'
import { bytes, fitStreams } from './sync'

const KEY = 'trace.v1'
export function checkpoint(streams: SavedStream[]): TraceCheckpoint {
  // No input, output, prompt, detail, or host call id crosses this boundary.
  const recent = streams.filter(s => !s.remoteStatusOnly && s.rows.length).map(s => {
    const title = s.title ? mask(s.title).replace(/\s+/g, ' ').trim().slice(0, 80) : ''
    return {
      ...s, workspaceName: mask(s.workspaceName), agent: mask(s.agent), ...(s.model ? { model: mask(s.model).slice(0, 64) } : {}),
      ...(title ? { title } : {}),
      rows: s.rows.filter(r => r.look !== 'think').slice(-150).map(({ id, turn, start, end, look, tool, summary, status, exitCode, changes, uncounted, callHash }) => ({
        id, turn, start, end, look, callHash, tool: mask(tool), summary: mask(summary).slice(0, 140), status, exitCode,
        changes: changes?.map(c => ({ ...c, file: mask(c.file) })), uncounted
      }))
    }
  })
  const rows = recent.flatMap(s => [...s.rows].reverse()).sort((a,b) => b.start - a.start)
  const keep = new Set(rows.slice(0, 150))
  for (const s of recent) s.rows = s.rows.filter(r => keep.has(r))
  const fitted = fitStreams(recent.filter(s => s.rows.length), 128 * 1024 - 64, 150)
  return JSON.parse(JSON.stringify({ version: 1, streams: fitted.filter(s => s.rows.length) })) as TraceCheckpoint
}
export function recover(value: unknown): SavedStream[] {
  const data = value as TraceCheckpoint | null
  if (data?.version !== 1 || !Array.isArray(data.streams) || bytes(data) >= 128 * 1024) return []
  const result = checkpoint(data.streams).streams
  for (const stream of result) {
    stream.state = 'unknown'
    for (const row of stream.rows) if (live(row)) { row.status = 'unknown'; row.end = null }
  }
  return result
}
export class Checkpoints {
  private chain = Promise.resolve()
  constructor(private storage: OrcaWorkerApi['storage'], private error: (failed: boolean) => void) {}
  async load() {
    try { return recover(await this.storage.get(KEY)) } catch { this.error(true); return [] }
  }
  save(streams: SavedStream[]) {
    const data = checkpoint(streams)
    this.chain = this.chain.then(async () => {
      try {
        if (data.streams.length) await this.storage.set(KEY, JSON.parse(JSON.stringify(data)))
        else await this.storage.delete(KEY)
        this.error(false)
      } catch { this.error(true) }
    })
    return this.chain
  }
}
