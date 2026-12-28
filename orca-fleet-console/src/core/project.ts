import type { AttentionState, ConsoleBucket, DirectorySnapshot, LedgerEntry, ProjectedRow, JumpTarget } from './model'
import { emptyCounts } from './model'
import { strings, type Strings } from './i18n'

export interface ProjectOptions {
  locale: string
  focusedWorkspaceId?: string | null
  maxPerBucket?: number
  maxRecent?: number
  confirmedMissing?: ReadonlySet<string>
}

const BUCKET_ORDER: AttentionState[] = ['needs_you', 'finished_unseen', 'running', 'acknowledged']

function reasonTextFor(entry: LedgerEntry, t: Strings, permission = false): string {
  if (entry.state === 'needs_you') {
    if (permission || entry.reason === 'permission') return t.reasonPermission
    if (entry.reason === 'unread') return t.reasonUnread
    return t.reasonNeeds
  }
  if (entry.state === 'finished_unseen') {
    if (entry.reason === 'unread') return t.reasonUnread
    if (entry.outcome === 'failure') return t.outcomeFailure
    if (entry.outcome === 'success') return t.outcomeSuccess
    return t.outcomeUnconfirmed
  }
  if (entry.state === 'running') return t.stateRunning
  return t.stateAcknowledged
}

function sinceAtOf(entry: LedgerEntry): number {
  if (entry.state === 'running') return entry.stateStartedAt ?? entry.firstSeenAt
  if (entry.state === 'finished_unseen') return entry.finishedAt ?? entry.stateStartedAt ?? entry.firstSeenAt
  if (entry.state === 'needs_you') return entry.stateStartedAt ?? entry.firstSeenAt
  return entry.acknowledgedAt ?? entry.finishedAt ?? entry.firstSeenAt
}

function label(value?: string | null) {
  const text = value?.trim()
  return !text || /^(?:identity:|wt2:|folder:|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:$|::))/i.test(text)
    ? null : text
}

export function jumpTarget(entry: LedgerEntry, directory: DirectorySnapshot): JumpTarget {
  if (entry.terminalId && directory.terminalOwners?.get(entry.terminalId) === entry.key) return 'terminal'
  return Object.hasOwn(directory.workspaces, entry.workspaceListId) ? 'workspace' : 'unresolved'
}

function buildRow(entry: LedgerEntry, directory: DirectorySnapshot, opts: ProjectOptions, t: Strings): ProjectedRow {
  const id = entry.workspaceListId
  const ws = directory.workspaces[id]
  const meta = directory.sessions[entry.key]
  const fallback = directory.displayNames && Object.hasOwn(directory.displayNames, id) ? directory.displayNames[id] : null
  const workspaceName = label(ws?.name) ?? label(fallback) ?? label(ws?.basename) ?? t.workspace
  const projectName = label(ws?.projectName)
  const target = jumpTarget(entry, directory)
  return {
    key: entry.key, workspaceName, projectName: projectName === workspaceName ? null : projectName,
    branch: label(ws?.branch) ?? label(meta?.branch), agent: label(meta?.agent),
    title: label(meta?.taskTitle) ?? label(meta?.historyTitle) ?? label(meta?.title) ?? workspaceName,
    state: entry.state, ...(entry.outcome ? { outcome: entry.outcome } : {}),
    reasonText: reasonTextFor(entry, t, ws?.permission),
    sinceAt: sinceAtOf(entry),
    isFocusedWorkspace: id === opts.focusedWorkspaceId,
    isRemote: !!ws?.hostId && ws.hostId !== 'local', isHiddenProject: !!ws?.hiddenProject,
    target, canRemove: target === 'unresolved' && !!opts.confirmedMissing?.has(entry.key),
    ...(ws?.terminalCount != null ? { terminalCount: ws.terminalCount } : {}),
    ...(meta?.history ? { history: meta.history } : {})
  }
}

function hashText(text: string): string {
  // FNV-1a 32-bit, hex — deterministic across worker instances
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function project(entries: readonly LedgerEntry[], directory: DirectorySnapshot, opts: ProjectOptions) {
  const t = strings(opts.locale)
  const titles = { needs_you: t.bucketNeeds, finished_unseen: t.bucketUnread, running: t.bucketRunning, acknowledged: t.bucketRecent }
  const counts = emptyCounts()
  const withSessions = new Set(entries.filter(e => !e.key.startsWith('w:')).map(e => e.workspaceListId))
  const rows = entries.filter(e => !(e.key.startsWith('w:') && withSessions.has(e.workspaceListId)))
    .map(e => buildRow(e, directory, opts, t))
  const buckets: ConsoleBucket[] = []
  for (const id of BUCKET_ORDER) {
    const group = rows.filter(row => row.state === id)
    if (!group.length) continue
    counts.total += group.length
    if (id === 'needs_you') counts.needsYou = group.length
    if (id === 'finished_unseen') {
      counts.unread = group.length
      counts.unreadFailure = group.filter(r => r.outcome === 'failure').length
    }
    if (id === 'running') counts.running = group.length
    if (id === 'acknowledged') counts.recent = group.length
    const limit = id === 'acknowledged' ? opts.maxRecent ?? 10 : opts.maxPerBucket ?? 20
    if (limit <= 0) continue
    group.sort((a, b) => {
      const hidden = Number(a.isHiddenProject) - Number(b.isHiddenProject)
      const failure = id === 'finished_unseen' ? Number(b.outcome === 'failure') - Number(a.outcome === 'failure') : 0
      const time = id === 'needs_you' ? a.sinceAt - b.sinceAt : b.sinceAt - a.sinceAt
      return hidden || failure || time || a.key.localeCompare(b.key)
    })
    buckets.push({ id, title: titles[id], totalCount: group.length, items: group.slice(0, limit) })
  }
  const rowsTruncated = buckets.some(b => b.items.length < b.totalCount)
  const viewHash = hashText(JSON.stringify([opts.locale, buckets, counts]))
  return { counts, viewHash, rowsTruncated, buckets }
}
