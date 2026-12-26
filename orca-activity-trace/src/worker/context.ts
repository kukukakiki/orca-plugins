import type { TraceContext } from '../core/model'
import { mask } from '../core/classify'

export interface Identity {
  workspaceId?: string | null
  workspaceListId?: string
  terminalId?: string | null
  sessionId?: string | null
  paneKey?: string
  agent?: string | null
}
type Workspace = { id: string; name: string; hostId: string | null }
export class ContextRegistry {
  focused: string | null = null
  private workspaces = new Map<string, Workspace>()
  private aliases = new Map<string, string>()
  private terminals = new Map<string, TraceContext>()
  private panes = new Map<string, TraceContext>()
  private sessions = new Map<string, TraceContext>()
  constructor(private rekey: (from: string, to: string) => void, private retire: (key: string) => void) {}

  catalog(rows: Workspace[]) {
    this.workspaces = new Map(rows.map(w => [w.id, w]))
    for (const ctx of new Set([...this.terminals.values(), ...this.sessions.values(), ...this.panes.values()])) this.decorate(ctx)
  }
  bindTerminal(terminalId: string, workspaceId: string) {
    // A listed terminal ties the context id and workspace.list id together on
    // hosts where the two API surfaces use different names for a workspace.
    const priorId = this.terminals.get(terminalId)?.workspaceId
    if (priorId && priorId === this.focused && !this.workspaces.has(priorId) && this.workspaces.has(workspaceId)) {
      this.aliases.set(priorId, workspaceId)
    }
    this.resolve({ terminalId, workspaceId })
  }
  focus(ctx: { workspaceId?: string; displayName: string; terminals: { id: string }[] } | null) {
    this.focused = ctx?.workspaceId ?? null
    if (!ctx?.workspaceId) return
    if (!this.workspaces.has(ctx.workspaceId)) this.workspaces.set(ctx.workspaceId, { id: ctx.workspaceId, name: ctx.displayName, hostId: null })
    // Only an explicit terminal listing establishes ownership, not the current focus.
    for (const t of ctx.terminals) this.resolve({ workspaceId: ctx.workspaceId, terminalId: t.id })
  }
  canonical(id: string | null) { return id ? this.aliases.get(id) ?? id : null }
  private decorate(ctx: TraceContext) {
    ctx.workspaceId = this.canonical(ctx.workspaceId)
    const w = this.workspaces.get(ctx.workspaceId ?? '')
    if (w) {
      ctx.workspaceName = mask(w.name).slice(0, 100)
      ctx.hostId = w.hostId
    }
    ctx.remoteStatusOnly = !!ctx.hostId && ctx.hostId !== 'local'
  }
  resolve(e: Identity): TraceContext {
    if (e.workspaceId && e.workspaceListId) this.aliases.set(e.workspaceId, e.workspaceListId)
    const workspace = this.canonical(e.workspaceListId || e.workspaceId || null)
    const prior = (e.terminalId && this.terminals.get(e.terminalId)) || (e.paneKey && this.panes.get(e.paneKey)) || undefined
    const session = e.sessionId ? this.sessions.get(e.sessionId) : undefined
    const replaced = prior && ((e.sessionId && prior.sessionId && prior.sessionId !== e.sessionId) ||
      (workspace && prior.workspaceId && this.canonical(prior.workspaceId) !== workspace))
    if (prior && replaced) {
      this.retire(prior.key)
      if (prior.paneKey) this.panes.delete(prior.paneKey)
      if (prior.terminalId) this.terminals.delete(prior.terminalId)
    }
    const ctx: TraceContext = session ?? (replaced ? undefined : prior) ?? {
      key: '', workspaceId: null, workspaceName: '', terminalId: null, paneKey: null, sessionId: null,
      hostId: null, generation: (prior?.generation ?? 0) + 1, remoteStatusOnly: false
    }
    const old = replaced ? undefined : prior
    if (e.terminalId && ctx.terminalId && ctx.terminalId !== e.terminalId && this.terminals.get(ctx.terminalId) === ctx) {
      this.terminals.delete(ctx.terminalId)
      ctx.generation++
    }
    ctx.workspaceId = workspace ?? ctx.workspaceId ?? old?.workspaceId ?? null
    ctx.terminalId = e.terminalId ?? ctx.terminalId ?? old?.terminalId ?? null
    ctx.paneKey = e.paneKey ?? ctx.paneKey ?? old?.paneKey ?? null
    ctx.sessionId = e.sessionId ?? ctx.sessionId
    const key = ctx.sessionId ? `s:${ctx.sessionId}` : ctx.terminalId ? `t:${ctx.terminalId}` : ctx.paneKey ? `p:${ctx.paneKey}` : `a:${ctx.workspaceId ?? '?'}:${mask(e.agent ?? 'agent')}`
    if (old?.key && old.key !== key) this.rekey(old.key, key)
    ctx.key = key
    if (ctx.sessionId) this.sessions.set(ctx.sessionId, ctx)
    if (ctx.terminalId) this.terminals.set(ctx.terminalId, ctx)
    if (ctx.paneKey) this.panes.set(ctx.paneKey, ctx)
    this.decorate(ctx)
    return ctx
  }
  current(ctx: TraceContext): boolean { return !!ctx.terminalId && this.terminals.get(ctx.terminalId)?.key === ctx.key }
}
