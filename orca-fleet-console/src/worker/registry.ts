/**
 * Workspace identity and hydration ordering (SPEC 2.1 / 4.1).
 * Canonical workspace id is always the `workspace.list` row id (the event `workspaceListId`);
 * the event `workspaceId` is only an alias learned opportunistically.
 */
import type { DirectorySnapshot, SessionMeta, WorkspaceDirectoryEntry } from '../core/model'
import type { Ledger, WorkspaceStatus } from '../core/ledger'
import type { HostResult } from 'orca/host'

export interface WorkspaceRuntime {
  entry: WorkspaceDirectoryEntry
  status: WorkspaceStatus
  hydrated: boolean
}

type Context = HostResult<'workspace.readContext'>

export class WorkspaceRegistry {
  private workspaces = new Map<string, WorkspaceRuntime>()
  private aliases = new Map<string, string>()
  private sessions = new Map<string, SessionMeta>()

  applyList(rows: HostResult<'workspace.list'>['workspaces'], projects: HostResult<'project.list'>['projects']): void {
    const byId = new Map(projects.map(p => [p.id, p]))
    this.workspaces.clear()
    for (const row of rows) {
      const project = row.projectId ? byId.get(row.projectId) : null
      this.workspaces.set(row.id, {
        entry: {
          workspaceListId: row.id, name: row.name, projectName: row.project ?? project?.name ?? null,
          projectId: row.projectId ?? null, branch: row.branch, hostId: row.hostId,
          hiddenProject: project?.hidden === true
        },
        status: row.status ?? {},
        hydrated: false
      })
    }
  }

  alias(raw: string | null | undefined, canonical?: string): string | null {
    if (canonical && raw) this.aliases.set(raw, canonical)
    return canonical || (raw && (this.aliases.get(raw) ?? raw)) || null
  }

  focus(context: Context): string | null {
    const id = this.alias(context?.workspaceId)
    if (!context || (id && this.has(id))) return id
    // Names alone are ambiguous across projects. Use a unique match for display only.
    const matches = [...this.workspaces.values()].filter(w => w.entry.name === context.displayName &&
      (!w.entry.branch || w.entry.branch === context.branch))
    return matches.length === 1 ? matches[0].entry.workspaceListId : id
  }

  remove(id: string): void {
    this.workspaces.delete(id)
    for (const [alias, canonical] of this.aliases) if (canonical === id) this.aliases.delete(alias)
    for (const [key, meta] of this.sessions) if (meta.workspaceListId === id) this.sessions.delete(key)
  }

  get(workspaceListId: string): WorkspaceRuntime | undefined {
    return this.workspaces.get(workspaceListId)
  }

  has(workspaceListId: string): boolean {
    return this.workspaces.has(workspaceListId)
  }

  get size(): number {
    return this.workspaces.size
  }

  session(key: string): SessionMeta | undefined {
    return this.sessions.get(key)
  }

  remember(meta: SessionMeta): void {
    this.sessions.set(meta.key, meta)
  }

  directory(): DirectorySnapshot {
    return {
      workspaces: Object.fromEntries([...this.workspaces].map(([id, runtime]) => [id, runtime.entry])),
      sessions: Object.fromEntries(this.sessions)
    }
  }

  /** Phase-2 order (SPEC 2.1): ledger workspaces → active/unread → workspaces with terminals. */
  hydrateOrder(ledger: Ledger): string[] {
    const withLedger: string[] = []
    const active: string[] = []
    const withTerminals: string[] = []
    const ledgerIds = new Set(ledger.all().map((entry) => entry.workspaceListId))
    for (const [id, runtime] of this.workspaces) {
      const status = runtime.status
      if (ledgerIds.has(id)) withLedger.push(id)
      else if (status.state === 'working' || status.state === 'permission' || status.state === 'done' || status.unread === true) active.push(id)
      else if ((status.terminalCount ?? 0) > 0) withTerminals.push(id)
    }
    return [...withLedger, ...active, ...withTerminals]
  }

  hydratedCount(): number {
    let count = 0
    for (const runtime of this.workspaces.values()) if (runtime.hydrated) count++
    return count
  }

  statuses(): Record<string, WorkspaceStatus> {
    return Object.fromEntries([...this.workspaces].map(([id, runtime]) => [id, runtime.status]))
  }
}
