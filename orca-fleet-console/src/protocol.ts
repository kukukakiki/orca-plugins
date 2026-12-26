/** Worker ↔ panel wire protocol for Fleet Console (SPEC 6.3). */
import type { ConsoleCounts, ConsoleSnapshot, ViewSpec } from './core/model'

export type JumpResult =
  | { ok: true; method: 'terminal' | 'workspace'; fallback?: boolean; markedRead: boolean }
  | { ok: false; reason: 'not_found' | 'workspace_missing' | 'open_failed' | 'syncing' }

declare module 'orca' {
  interface PluginRequests {
    'console.sync': { input: { revision?: number; locale?: string } | undefined; output: ConsoleSnapshot }
    'console.setView': { input: Partial<ViewSpec>; output: ConsoleSnapshot }
    'console.jump': { input: { key: string }; output: JumpResult }
    'console.markRead': { input: { key: string }; output: { ok: boolean } }
    'console.markAllRead': { input?: undefined; output: { count: number; undoable: boolean } }
    'console.undoMarkAll': { input?: undefined; output: { restored: number } }
    'console.dismiss': { input: { key: string }; output: { ok: boolean } }
    'console.dismissAllNeeds': { input?: undefined; output: { count: number } }
    'console.remove': { input: { key: string }; output: { ok: boolean } }
    'console.refresh': { input?: undefined; output: { ok: boolean } }
  }
  interface PluginPanelEvents {
    'console.update': ConsoleSnapshot
    'console.invalidate': { epoch: string; revision: number; counts: ConsoleCounts }
  }
}
