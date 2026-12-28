import type { ActivityDetail, Cursor, Scope, SyncResult, TraceDelta } from './core/model'

declare module 'orca' {
  interface PluginRequests {
    'trace.sync': { input: Partial<Cursor> & { locale?: string }; output: SyncResult }
    'trace.detail': { input: { id: string }; output: ActivityDetail | null }
    'trace.setScope': { input: { scope: Scope }; output: Scope }
    'trace.setDemo': { input: { on: boolean }; output: boolean }
    'trace.focus': { input: { key: string }; output: { focused: boolean } }
    'trace.reset': { output: null }
  }
  interface PluginPanelEvents {
    'trace.delta': TraceDelta
    'trace.invalidate': Cursor
  }
}
