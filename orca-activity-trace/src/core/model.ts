export type LookKey = 'think' | 'read' | 'list' | 'edit' | 'write' | 'shell' | 'search' | 'web' | 'browser' | 'agent' | 'plan' | 'ask' | 'mcp' | 'orca' | 'skill' | 'other'
export type ActivityStatus = 'running' | 'asking' | 'completed' | 'failed' | 'canceled' | 'unknown'
export type AgentState = 'working' | 'blocked' | 'waiting' | 'done' | 'unknown'
export type Scope = 'focused' | 'all'
export interface Settings {
  scope: Scope
  transcripts: boolean
  fold: boolean
  foldFailed: boolean
  density: 'compact' | 'standard'
  strength: 'full' | 'soft' | 'faded' | 'dim'
  loader: 'spinner' | 'sparkle' | 'orb' | 'snake' | 'matrix'
  statusBar: boolean
}
export const defaults: Settings = { scope: 'focused', transcripts: true, fold: true, foldFailed: false, density: 'compact', strength: 'full', loader: 'spinner', statusBar: true }
export type Change = { file: string; added: number; removed: number }
export type ActivityDetail = { command?: string; path?: string; diff?: string; note?: string; error?: string }
export interface Activity {
  id: string
  turn: string
  tool: string
  look: LookKey
  summary: string
  status: ActivityStatus
  start: number
  end: number | null
  exitCode?: number
  changes?: Change[]
  uncounted?: number
}
export interface Segment { id: string; rows: Activity[]; ended: boolean }
export interface TraceContext {
  key: string
  workspaceId: string | null
  workspaceName: string
  terminalId: string | null
  paneKey: string | null
  sessionId: string | null
  hostId: string | null
  generation: number
  remoteStatusOnly: boolean
}
export interface ActivityStream extends TraceContext {
  agent: string
  model?: string
  title?: string
  archived?: boolean
  state: AgentState
  since: number
  rows: Activity[]
}
export type TraceHealth = { droppedEvents: number; truncated: boolean; storageError: boolean }
export type Cursor = { epoch: string; revision: number }
export interface TraceSnapshot extends Cursor {
  settings: Settings
  demo: boolean
  health: TraceHealth
  streams: ActivityStream[]
}
export interface TraceDelta extends Omit<TraceSnapshot, 'streams'> {
  base: number
  order: string[]
  // A rowOrder means rows contains upserts only; omitted ids are evictions.
  changed: (ActivityStream & { rowOrder?: string[] })[]
}
export type SyncResult = { snapshot: TraceSnapshot } | { deltas: TraceDelta[] }
export type SavedStream = Omit<ActivityStream, 'rows'> & { rows: (Activity & { callHash?: string })[] }
export type TraceCheckpoint = { version: 1; streams: SavedStream[] }
export function live(row: Activity): boolean { return row.status === 'running' || row.status === 'asking' }
export function waiting(state: AgentState): boolean { return state === 'waiting' || state === 'blocked' }
