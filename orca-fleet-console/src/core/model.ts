export type AttentionState = 'needs_you' | 'running' | 'finished_unseen' | 'acknowledged'
export type Outcome = 'success' | 'failure' | 'unconfirmed'
export type ReadBy = 'user' | 'focus' | 'auto'
export type EntryKind = 'agent' // v2 extends 'history' | 'automation'
export type EntryReason = 'unread' | 'permission'
export type JumpTarget = 'terminal' | 'workspace' | 'unresolved'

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
  lastActivityAt?: number
  finishedAt?: number
  acknowledgedAt?: number
  readBy?: ReadBy
  priorUnseen?: { outcome: Outcome; finishedAt: number }
  reason?: EntryReason // only for w: entries
}

export interface ProjectedRow {
  key: string
  workspaceName: string
  projectName: string | null
  branch: string | null
  agent: string | null
  title: string
  state: AttentionState
  outcome?: Outcome
  reasonText: string
  sinceAt: number
  isFocusedWorkspace: boolean
  isRemote: boolean
  isHiddenProject: boolean
  target: JumpTarget
  canRemove: boolean
  terminalCount?: number
  history?: HistoryStats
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
  id: AttentionState
  title: string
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
  permission?: boolean
  basename?: string
  terminalCount?: number
}

export interface HistoryStats {
  messageCount: number
  totalTokens: number
  createdAt: number | null
  updatedAt: number
}

export interface SessionMeta {
  key: string // matches LedgerEntry.key (s:<id> / t:<id> / p:<pane>)
  agent: string | null
  title: string | null
  taskTitle?: string | null
  workspaceListId?: string
  historyTitle?: string
  branch?: string | null
  history?: HistoryStats
}

export interface DirectorySnapshot {
  workspaces: Record<string, WorkspaceDirectoryEntry>
  sessions: Record<string, SessionMeta>
  displayNames?: Record<string, string>
  terminalOwners?: ReadonlyMap<string, string>
}

export function emptyCounts(): ConsoleCounts {
  return { total: 0, needsYou: 0, unread: 0, unreadFailure: 0, running: 0, recent: 0 }
}

export function emptyDirectory(): DirectorySnapshot {
  return { workspaces: {}, sessions: {} }
}
