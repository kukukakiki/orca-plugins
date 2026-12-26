/** Fleet Console core data model (SPEC 6.1), with v1.5/v2 extension slots. */

export type AttentionState = 'needs_you' | 'running' | 'finished_unseen' | 'acknowledged'
export type Outcome = 'success' | 'failure' | 'unconfirmed'
export type ReadBy = 'user' | 'focus' | 'auto'
export type GroupBy = 'session' | 'workspace' | 'project' // v1 implements session & project; v1.5 enables workspace multi-pane expansion
export type EntryKind = 'agent' // v2 extends 'history' | 'automation'
export type EntryReason = 'unread' | 'permission'
export type FilterState = 'all' | 'needs_you' | 'running' | 'finished_unseen'

export interface LedgerEntry {
  key: string
  kind: EntryKind
  workspaceListId: string
  sessionId?: string
  terminalId?: string
  paneKey?: string
  state: AttentionState
  outcome?: Outcome
  firstSeenAt: number
  stateStartedAt?: number
  finishedAt?: number
  acknowledgedAt?: number
  readBy?: ReadBy
  priorUnseen?: { outcome: Outcome; finishedAt: number }
  reason?: EntryReason // only for w: entries
  flags?: { pinned?: boolean; muted?: boolean } // v2 reserved: mute=projection filter, pin=sort weight
}

export interface ViewSpec {
  groupBy: GroupBy
  bucketBy: 'attention'
  filterState: FilterState
  collapsed: string[]
}

export interface ProjectedRow {
  key: string
  kind: EntryKind
  bucket: AttentionState
  workspaceListId: string
  workspaceName: string
  projectName: string | null // already deduped against workspaceName in core/
  branch: string | null
  agent: string | null
  title: string | null // already deduped against workspaceName in core/
  state: AttentionState
  outcome?: Outcome
  reasonText: string // already formatted per locale
  sinceAt: number // running=stateStartedAt, finished=finishedAt, fallback=firstSeenAt
  isFocusedWorkspace: boolean
  isRemote: boolean
  isHiddenProject: boolean
  canJumpTerminal: boolean
  canJumpWorkspace: boolean
  children?: ProjectedRow[] // v1.5 multi-pane expansion reserved
}

export interface ConsoleCounts {
  total: number
  needsYou: number
  unread: number
  unreadFailure: number
  running: number
  recent: number
}

export interface ConsoleBucket {
  id: string
  title: string
  state?: AttentionState
  count: number
  totalCount: number
  items: ProjectedRow[]
}

export interface ConsoleSnapshot {
  epoch: string
  revision: number
  generatedAt: number
  partial: boolean
  hydratedWorkspaces: number
  totalWorkspaces: number
  truncated: boolean
  rowsTruncated: boolean
  storageDegraded: boolean
  canUndoMarkAll: boolean
  counts: ConsoleCounts
  view: ViewSpec
  viewHash: string
  buckets: ConsoleBucket[]
}

/** Directory info project() needs; no display strings are ever read from the ledger itself. */
export interface WorkspaceDirectoryEntry {
  workspaceListId: string
  name: string
  projectName: string | null
  projectId: string | null
  branch: string | null
  hostId: string | null
  hiddenProject: boolean
}

export interface SessionMeta {
  key: string // matches LedgerEntry.key (s:<id> / t:<id> / p:<pane>)
  agent: string | null
  title: string | null
  taskTitle?: string | null
  workspaceListId?: string
}

export interface DirectorySnapshot {
  workspaces: Record<string, WorkspaceDirectoryEntry>
  sessions: Record<string, SessionMeta>
}

export function defaultViewSpec(): ViewSpec {
  return { groupBy: 'session', bucketBy: 'attention', filterState: 'all', collapsed: ['acknowledged'] }
}

export function normalizeView(raw: unknown, base = defaultViewSpec()): ViewSpec {
  if (!raw || typeof raw !== 'object') return base
  const { groupBy, filterState, collapsed } = raw as Partial<ViewSpec>
  return {
    groupBy: groupBy === 'project' || groupBy === 'session' ? groupBy : base.groupBy,
    bucketBy: 'attention',
    filterState: filterState === 'all' || filterState === 'needs_you' || filterState === 'running' ||
      filterState === 'finished_unseen' ? filterState : base.filterState,
    collapsed: Array.isArray(collapsed)
      ? [...new Set(collapsed.filter(id => typeof id === 'string' && /^(needs_you|finished_unseen|running|acknowledged|project:[0-9a-f]{8})$/.test(id)))]
      : base.collapsed
  }
}

export function emptyCounts(): ConsoleCounts {
  return { total: 0, needsYou: 0, unread: 0, unreadFailure: 0, running: 0, recent: 0 }
}

export function emptyDirectory(): DirectorySnapshot {
  return { workspaces: {}, sessions: {} }
}
