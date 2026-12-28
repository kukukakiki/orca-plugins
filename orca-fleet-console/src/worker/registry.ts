import type { HostResult } from 'orca/host'
import type { Ledger, WorkspaceStatus } from '../core/ledger'
import type { DirectorySnapshot, LedgerEntry, SessionMeta, WorkspaceDirectoryEntry } from '../core/model'

interface WorkspaceRuntime {
  entry: WorkspaceDirectoryEntry
  status: WorkspaceStatus
  hydrated: boolean
}

type Context = HostResult<'workspace.readContext'>

export class WorkspaceRegistry {
  private workspaces = new Map<string, WorkspaceRuntime>()
  private aliases = new Map<string, string>()
  private sessions = new Map<string, SessionMeta>()
  private names = new Map<string, string>()
  private terminals = new Map<string, string>()
  private owners = new Map<string, string>()
  private cachedWorkspaces = new Map<string, string>()
  private context: Context = null

  constructor(private ledger: Ledger) {}

  applyList(rows: HostResult<'workspace.list'>['workspaces'], projects: HostResult<'project.list'>['projects']) {
    const prior = [...this.aliases]
    this.workspaces.clear()
    this.terminals.clear()
    this.owners.clear()
    this.cachedWorkspaces.clear()
    for (const row of rows) {
      const project = projects.find(p => p.id === row.projectId && (p.hostId ?? 'local') === (row.hostId ?? 'local'))
      this.workspaces.set(row.id, {
        entry: {
          workspaceListId: row.id, name: row.name, projectName: row.project?.trim() || project?.name || null,
          projectId: row.projectId ?? null, branch: row.branch, hostId: row.hostId,
          hiddenProject: project?.hidden === true, terminalCount: row.status?.terminalCount,
          permission: row.status?.state === 'permission', basename: row.path.split(/[\\/]/).filter(Boolean).pop()
        },
        status: row.status ?? {}, hydrated: false
      })
    }
    for (const [raw, id] of prior) {
      if (this.has(raw)) {
        this.aliases.delete(raw)
        this.learn(id, raw)
      }
    }
    // Accept only exact alternate spellings, never a UUID suffix or a display name.
    const paths = new Map<string, string | null>()
    for (const row of rows) {
      if (row.id.startsWith('identity:wt2:')) this.learn(row.id.slice(9), row.id)
      if (row.id.startsWith('wt2:')) this.learn('identity:' + row.id, row.id)
      if (row.kind === 'worktree' && row.projectId && row.path) {
        const raw = row.projectId + '::' + row.path
        paths.set(raw, paths.has(raw) ? null : row.id)
      }
    }
    for (const [raw, id] of paths) if (id) this.learn(raw, id)
    for (const e of this.ledger.all()) {
      const id = this.canonical(e.workspaceListId)
      if (this.has(id)) this.ledger.rekeyWorkspace(e.workspaceListId, id)
      else if (e.terminalId) this.cachedWorkspaces.set(e.terminalId, id)
    }
  }

  private learn(raw: string | null | undefined, id: string) {
    if (!raw || raw === id || this.has(raw)) return
    if (this.aliases.get(raw) === id) return
    for (const [alias, target] of this.aliases) if (target === raw) this.aliases.set(alias, id)
    this.aliases.set(raw, id)
    this.ledger.rekeyWorkspace(raw, id)
    for (const [key, meta] of this.sessions) {
      if (meta.workspaceListId !== raw && key !== 'w:' + raw) continue
      meta.workspaceListId = id
      if (key === 'w:' + raw) {
        this.sessions.delete(key)
        meta.key = 'w:' + id
        if (this.ledger.get(meta.key)) this.sessions.set(meta.key, meta)
      }
    }
    if (this.names.has(raw)) this.names.set(id, this.names.get(raw)!)
  }

  alias(raw: string | null | undefined, listId?: string): string | null {
    if (listId) {
      const id = this.canonical(listId)
      if (!this.has(id) && raw && this.has(this.canonical(raw))) {
        const known = this.canonical(raw)
        this.learn(listId, known)
        return known
      }
      this.learn(raw, id)
      return id
    }
    return raw ? this.canonical(raw) : null
  }

  private canonical(id: string) {
    return this.has(id) ? id : this.aliases.get(id) ?? id
  }

  openIds(id: string) {
    if (!this.has(id)) return []
    return [id, ...Array.from(this.aliases).filter(([raw, target]) => target === id && !this.has(raw)).map(([raw]) => raw)]
  }

  focus(context: Context): string | null {
    this.context = context
    if (!context) return null
    const raw = context.workspaceId
    if (raw && context.displayName) this.names.set(raw, context.displayName)
    const ids = new Set(context.terminals.map(t => this.terminals.get(t.id)).filter(id => id !== undefined))
    if (ids.size === 1) this.learn(raw, [...ids][0])
    const id = this.alias(raw) ?? (ids.size === 1 ? [...ids][0] : null)
    if (id && this.has(id)) {
      const ws = this.get(id)!.entry
      if (!ws.branch && context.branch) ws.branch = context.branch
      if (context.displayName) this.names.set(id, context.displayName)
      return id
    }
    // Ambiguous names never establish ownership or authorize a jump.
    const matches = [...this.workspaces.values()].filter(w => w.entry.name === context.displayName &&
      (!w.entry.branch || w.entry.branch === context.branch))
    return matches.length === 1 ? matches[0].entry.workspaceListId : id
  }

  bindTerminal(terminalId: string, workspaceId: string) {
    this.terminals.set(terminalId, workspaceId)
    if (this.context?.terminals.some(t => t.id === terminalId)) this.focus(this.context)
    const key = this.owners.get(terminalId)
    // A cached terminal can link a workspace, never prove current session ownership.
    const raw = key ? this.ledger.get(key)?.workspaceListId : this.cachedWorkspaces.get(terminalId)
    this.learn(raw, workspaceId)
  }

  resolve(raw: string | null, listId?: string, terminalId?: string, sessionId?: string) {
    const id = this.alias(raw, listId)
    const previous = sessionId && this.ledger.get('s:' + sessionId)?.workspaceListId
    if (id && this.has(id)) {
      this.learn(previous, id)
      return id
    }
    const known = (terminalId && this.terminals.get(terminalId)) || previous
    if (known && this.has(known)) {
      this.learn(raw, known)
      this.learn(listId, known)
      this.learn(previous, known)
      return known
    }
    return id
  }

  claim(e: LedgerEntry) {
    if (!e.terminalId) return
    this.owners.set(e.terminalId, e.key)
    if (this.has(e.workspaceListId)) this.bindTerminal(e.terminalId, e.workspaceListId)
  }

  owner(terminal: string) { return this.owners.get(terminal) }

  remove(id: string) {
    this.workspaces.delete(id)
    this.names.delete(id)
    for (const [alias, canonical] of this.aliases) if (canonical === id) this.aliases.delete(alias)
    for (const [key, meta] of this.sessions) if (meta.workspaceListId === id) this.sessions.delete(key)
    for (const [terminal, owner] of this.terminals) if (owner === id) {
      this.terminals.delete(terminal)
      this.owners.delete(terminal)
    }
  }

  get(id: string) { return this.workspaces.get(id) }
  has(id: string) { return this.workspaces.has(id) }
  get size() { return this.workspaces.size }
  session(key: string) { return this.sessions.get(key) }
  remember(meta: SessionMeta) { this.sessions.set(meta.key, meta) }

  applyHistory(history: HostResult<'agent.listSessions'>) {
    for (const session of history.sessions) {
      const directKey = 's:' + session.sessionId
      const suffix = session.sessionId ? '_' + session.sessionId + '.jsonl' : ''
      const entry = this.ledger.get(directKey)
        ?? (suffix ? this.ledger.all().find(e => e.sessionId?.endsWith(suffix)) : undefined)
      if (!entry) continue
      const key = entry.key
      const raw = this.alias(session.workspaceId)
      const listed = this.get(entry.workspaceListId)
      const ws = listed ?? (raw ? this.get(raw) : undefined)
      if (!ws && (session.hostId !== 'local' || (raw && raw !== entry.workspaceListId))) continue
      if (ws && (ws.entry.hostId ?? 'local') !== session.hostId) continue
      if (listed && raw && this.has(raw) && raw !== entry.workspaceListId) continue
      if (ws) {
        this.learn(entry.workspaceListId, ws.entry.workspaceListId)
        this.learn(session.workspaceId, ws.entry.workspaceListId)
      }
      const prev = this.session(key)
      const { messageCount, totalTokens, createdAt, updatedAt } = session
      this.remember({ ...prev, key, workspaceListId: entry.workspaceListId,
        agent: prev?.agent?.trim() || session.agent || null, title: prev?.title ?? null,
        historyTitle: session.title?.trim(), branch: session.branch,
        history: { messageCount, totalTokens, createdAt, updatedAt } })
    }
  }

  directory(): DirectorySnapshot {
    return {
      workspaces: Object.fromEntries([...this.workspaces].map(([id, runtime]) => [id, runtime.entry])),
      sessions: Object.fromEntries(this.sessions), displayNames: Object.fromEntries(this.names), terminalOwners: this.owners
    }
  }

  hydrateOrder() {
    const ledgerIds = new Set(this.ledger.all().map(e => e.workspaceListId))
    const order: string[][] = [[], [], []]
    for (const [id, { status }] of this.workspaces) {
      if (ledgerIds.has(id)) order[0].push(id)
      else if (status.state === 'working' || status.state === 'permission' || status.state === 'done' || status.unread) order[1].push(id)
      else if (status.state === 'active' || status.terminalCount) order[2].push(id)
    }
    return order.flat()
  }

  hydratedCount() {
    return [...this.workspaces.values()].filter(w => w.hydrated).length
  }

  statuses() {
    return Object.fromEntries([...this.workspaces].map(([id, runtime]) => [id, runtime.status]))
  }
}
