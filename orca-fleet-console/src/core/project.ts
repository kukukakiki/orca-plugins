/**
 * Pure projection: ledger entries + directory metadata → console view (SPEC 3 / 6.2).
 * No I/O, no state: all sorting, deduping, bucket caps and hashing happen here so both
 * the worker and the tests can trust identical output. The panel only renders.
 */
import type {
  AttentionState,
  ConsoleBucket,
  ConsoleCounts,
  ConsoleSnapshot,
  DirectorySnapshot,
  LedgerEntry,
  ProjectedRow,
  SessionMeta,
  ViewSpec,
  WorkspaceDirectoryEntry
} from './model'
import { emptyCounts } from './model'
import { strings, type Strings } from './i18n'

export type ProjectedView = Omit<
  ConsoleSnapshot,
  'epoch' | 'revision' | 'generatedAt' | 'partial' | 'hydratedWorkspaces' | 'totalWorkspaces' | 'truncated' | 'storageDegraded' | 'canUndoMarkAll'
>

export interface ProjectOptions {
  locale: string
  focusedWorkspaceId?: string | null
  maxPerBucket?: number // default 20
  maxRecent?: number // settings.showRecentCount, default 10
}

const DEFAULT_MAX_PER_BUCKET = 20
const DEFAULT_MAX_RECENT = 10

const BUCKET_ORDER: AttentionState[] = ['needs_you', 'finished_unseen', 'running', 'acknowledged']

function reasonTextFor(entry: LedgerEntry, t: Strings): string {
  if (entry.state === 'needs_you') {
    if (entry.reason === 'permission') return t.reasonPermission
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

function dedupe(value: string | null | undefined, against: string): string | null {
  const v = (value ?? '').trim()
  if (!v || v === against) return null
  return v
}

function workspaceFallback(workspaceListId: string): WorkspaceDirectoryEntry {
  return {
    workspaceListId,
    name: workspaceListId,
    projectName: null,
    projectId: null,
    branch: null,
    hostId: null,
    hiddenProject: false
  }
}

export function buildRow(
  entry: LedgerEntry,
  directory: DirectorySnapshot,
  opts: ProjectOptions,
  t: Strings
): ProjectedRow {
  const ws = directory.workspaces[entry.workspaceListId] ?? workspaceFallback(entry.workspaceListId)
  const meta: SessionMeta | undefined = directory.sessions[entry.key]
  const workspaceName = ws.name
  return {
    key: entry.key,
    kind: entry.kind,
    bucket: entry.state,
    workspaceListId: entry.workspaceListId,
    workspaceName,
    projectName: dedupe(ws.projectName, workspaceName),
    branch: ws.branch ?? null,
    agent: meta?.agent ?? null,
    title: dedupe(meta?.title, workspaceName) ?? dedupe(meta?.taskTitle, workspaceName),
    state: entry.state,
    ...(entry.outcome !== undefined ? { outcome: entry.outcome } : {}),
    reasonText: reasonTextFor(entry, t),
    sinceAt: sinceAtOf(entry),
    isFocusedWorkspace: entry.workspaceListId === opts.focusedWorkspaceId,
    isRemote: ws.hostId != null && ws.hostId !== 'local',
    isHiddenProject: ws.hiddenProject,
    canJumpTerminal: entry.terminalId != null && entry.key !== `w:${entry.workspaceListId}`,
    canJumpWorkspace: Object.hasOwn(directory.workspaces, entry.workspaceListId)
  }
}

function sortBucket(state: AttentionState, rows: ProjectedRow[]): ProjectedRow[] {
  return rows.sort((a, b) => {
    const hidden = Number(a.isHiddenProject) - Number(b.isHiddenProject)
    const failure = state === 'finished_unseen' ? Number(b.outcome === 'failure') - Number(a.outcome === 'failure') : 0
    const time = state === 'needs_you' ? a.sinceAt - b.sinceAt : b.sinceAt - a.sinceAt
    return hidden || failure || time || a.key.localeCompare(b.key)
  })
}

function bucketOf(state: AttentionState, all: ProjectedRow[], limit: number, t: Strings): ConsoleBucket {
  const sorted = sortBucket(state, all)
  const items = sorted.slice(0, limit)
  return {
    id: state,
    title: state === 'needs_you' ? t.bucketNeeds : state === 'finished_unseen' ? t.bucketUnread : state === 'running' ? t.bucketRunning : t.bucketRecent,
    state,
    count: items.length,
    totalCount: sorted.length,
    items
  }
}

function projectByProject(rows: ProjectedRow[], directory: DirectorySnapshot, limit: number, t: Strings): ConsoleBucket[] {
  const groups = new Map<string, ProjectedRow[]>()
  for (const row of rows) {
    const name = directory.workspaces[row.workspaceListId]?.projectName || ''
    const list = groups.get(name)
    if (list) list.push(row)
    else groups.set(name, [row])
  }
  return [...groups].sort(([a], [b]) => (a || t.ungrouped).localeCompare(b || t.ungrouped)).map(([title, group]) => {
    const items = group.slice(0, limit)
    return { id: `project:${hashText(title)}`, title: title || t.ungrouped, count: items.length, totalCount: group.length, items }
  })
}

/** Include all visible metadata and actions, but not revision or clock ticks. */
export function hashView(view: ViewSpec, buckets: ConsoleBucket[], counts: ConsoleCounts, locale: string): string {
  return hashText(JSON.stringify([locale, view, buckets, counts]))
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

export function project(
  entries: readonly LedgerEntry[], view: ViewSpec, directory: DirectorySnapshot, opts: ProjectOptions
): ProjectedView {
  const t = strings(opts.locale)
  const maxPerBucket = opts.maxPerBucket ?? DEFAULT_MAX_PER_BUCKET
  const maxRecent = opts.maxRecent ?? DEFAULT_MAX_RECENT
  const limits: Record<AttentionState, number> = {
    needs_you: maxPerBucket,
    finished_unseen: maxPerBucket,
    running: maxPerBucket,
    acknowledged: maxRecent
  }

  const withSessions = new Set(entries.filter(e => !e.key.startsWith('w:')).map(e => e.workspaceListId))
  let rows = entries
    .filter(e => e.kind === 'agent' && !(e.key.startsWith('w:') && withSessions.has(e.workspaceListId)))
    .map(entry => buildRow(entry, directory, opts, t))

  const counts = emptyCounts()
  counts.total = rows.length
  for (const row of rows) {
    if (row.state === 'needs_you') counts.needsYou++
    else if (row.state === 'finished_unseen') {
      counts.unread++
      if (row.outcome === 'failure') counts.unreadFailure++
    } else if (row.state === 'running') counts.running++
    else counts.recent++
  }

  if (view.filterState !== 'all') rows = rows.filter((row) => row.bucket === view.filterState)

  const inbox = BUCKET_ORDER
    .filter(state => state !== 'acknowledged' || maxRecent > 0)
    .map(state => bucketOf(state, rows.filter(r => r.bucket === state),
      view.groupBy === 'project' && state !== 'acknowledged' ? rows.length : limits[state], t))
    .filter(bucket => bucket.totalCount > 0)
  const buckets = view.groupBy === 'project'
    ? projectByProject(inbox.flatMap(bucket => bucket.items), directory, maxPerBucket, t)
    : inbox
  const rowsTruncated = buckets.some(bucket => bucket.count < bucket.totalCount) ||
    inbox.some(bucket => bucket.count < bucket.totalCount)

  return {
    counts,
    view,
    viewHash: hashView(view, buckets, counts, opts.locale),
    rowsTruncated,
    buckets
  }
}
