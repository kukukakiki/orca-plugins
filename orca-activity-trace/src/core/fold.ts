// summarize() follows changeSummary in paseo-chat-polish's shared/recap.ts (Hieu Le, MIT) — see NOTICE.
import { live, type Activity, type ActivityStream, type Change, type Segment, type Settings } from './model'
import { diffBlocks } from './diffstat'

export function segments(stream: ActivityStream): Segment[] {
  const groups: Segment[] = []
  for (const row of stream.rows) {
    let group = groups.at(-1)
    if (!group || group.id !== row.turn) {
      group = { id: row.turn, rows: [], ended: true }
      groups.push(group)
    }
    group.rows.push(row)
    if (live(row)) group.ended = false
  }
  if (groups.length && stream.state !== 'done' && stream.state !== 'unknown') groups[groups.length - 1].ended = false
  return groups
}

export function summarize(rows: Activity[], now: number) {
  const files = new Map<string, Change>(), failures: Activity[] = []
  let start = Infinity, end = 0, added = 0, removed = 0, uncounted = 0
  for (const row of rows) {
    start = Math.min(start, row.start)
    end = Math.max(end, row.end ?? (live(row) ? now : row.start))
    if (row.status === 'failed') failures.push(row)
    if (row.status !== 'completed') continue
    uncounted += row.uncounted ?? 0
    for (const c of row.changes ?? []) {
      const file = files.get(c.file) ?? { file: c.file, added: 0, removed: 0 }
      file.added += c.added; file.removed += c.removed
      added += c.added; removed += c.removed
      files.set(file.file, file)
    }
  }
  return { duration: Math.max(0, end - start), files: [...files.values()], added, removed, uncounted,
    blocks: diffBlocks(added, removed), failures, commands: failures.filter(r => r.look === 'shell') }
}

export function fold(segment: Segment, settings: Pick<Settings, 'fold' | 'foldFailed'>, expanded?: boolean) {
  const { rows } = segment
  const ended = segment.ended && !rows.some(live)
  const eligible = rows.filter(r => !live(r) && (settings.foldFailed || r.status !== 'failed'))
  const earlier = eligible.slice(0, -2)
  const group = ended ? rows : earlier.length >= 2 ? earlier : []
  const open = expanded ?? (ended && !settings.foldFailed && rows.some(r => r.status === 'failed'))
  const hidden = new Set(settings.fold && !open ? group : [])
  return { ended, open, group: settings.fold ? group : [], visible: rows.filter(r => !hidden.has(r)) }
}
