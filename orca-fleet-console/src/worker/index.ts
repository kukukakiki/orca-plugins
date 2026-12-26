import type { HostResult, JsonValue } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import type { JumpResult } from '../protocol'
import { strings } from '../core/i18n'
import { Ledger, entryKeyFor } from '../core/ledger'
import { defaultViewSpec, normalizeView, type ConsoleSnapshot } from '../core/model'
import { project } from '../core/project'
import { WorkspaceRegistry } from './registry'
import { LedgerStore } from './storage'
import { SnapshotSync } from './sync'

let stop: (() => Promise<void>) | undefined

export async function deactivate() {
  const cleanup = stop
  stop = undefined
  await cleanup?.()
}

export default function activate(orca: OrcaWorkerApi) {
  const { host, panels, events, commands } = orca
  const registry = new WorkspaceRegistry()
  const store = new LedgerStore(orca.storage, () => publish())
  const epoch = `${Date.now()}-${Math.random()}`
  let ledger = new Ledger()
  let settings: Record<string, JsonValue> = {}
  let view = defaultViewSpec()
  let locale = 'en'
  let focused: string | null = null
  let revision = 0
  let partial = true
  let truncated = false
  let stopped = false
  let coldKeys: string[] = []
  let loaded = false
  let undoTimer: ReturnType<typeof setTimeout> | undefined
  let ready!: () => void
  const initialized = new Promise<void>(resolve => { ready = resolve })
  let hydrating: Promise<void> | undefined
  const changed = new Set<string>()
  const removed = new Set<string>()
  const saveNow = () => store.saveNow(ledger, view, registry.directory().sessions)

  function snapshot(): ConsoleSnapshot {
    const generatedAt = Date.now()
    return {
      ...project(ledger.all(), view, registry.directory(), {
        locale, focusedWorkspaceId: focused,
        maxRecent: typeof settings.showRecentCount === 'number' ? settings.showRecentCount : 10
      }),
      epoch, revision: ++revision, generatedAt, partial, truncated,
      totalWorkspaces: registry.size, hydratedWorkspaces: registry.hydratedCount(),
      storageDegraded: store.degraded, canUndoMarkAll: ledger.canUndoMarkAll(generatedAt)
    }
  }

  function status({ counts }: Pick<ConsoleSnapshot, 'counts'>) {
    const { needsYou, unread, unreadFailure, running } = counts
    const t = strings(locale)
    const parts = [needsYou && `${needsYou} ${t.filterNeeds}`, unread && `${unread} ${t.filterUnread}`].filter(Boolean)
    const text = parts.length ? `◆ ${parts.join(' · ')}` : running ? `● ${running} ${t.stateRunning}` : 'Fleet'
    void host.call('statusBar.update', {
      id: 'fleet-console', text: text.slice(0, 64), visible: !!parts.length || settings.hideIdleStatusBar !== true,
      tooltip: `Fleet Console · ${text} (Mod+Alt+U)`,
      tone: needsYou ? 'warning' : unreadFailure ? 'danger' : unread ? 'accent' : 'neutral'
    }).catch(() => {}) // Desktop only.
  }

  const sync = new SnapshotSync({
    update(s) { status(s); panels.post('console.update', s) },
    invalidate(s) { status(s); panels.post('console.invalidate', s) }
  })
  function publish(immediate = false) {
    const s = snapshot()
    if (!stopped) {
      if (immediate) sync.flushNow(s)
      else sync.schedule(s)
    }
    return s
  }
  function eventChanged() {
    if (stopped) return
    store.scheduleSave(saveNow)
    publish()
  }
  async function commit<T>(result: T) {
    await saveNow()
    publish()
    return result
  }

  async function hydrate(cold: boolean) {
    changed.clear()
    removed.clear()
    const [saved, prefs, projects, list, context] = await Promise.all([
      cold ? store.load() : null,
      orca.settings.get().catch(() => settings),
      host.call('project.list').catch(() => null),
      host.call('workspace.list', { includeStatus: true }).catch(() => null),
      host.call('workspace.readContext').catch(() => null)
    ])
    if (stopped) { ready(); return }
    settings = prefs
    if (saved) {
      ledger = Ledger.fromEntries(saved.entries)
      view = saved.hasView ? saved.view : normalizeView({ groupBy: settings.defaultView })
      for (const meta of saved.recent) if (ledger.get(meta.key)) registry.remember(meta)
    }
    loaded = true
    coldKeys = ledger.all().map(e => e.key)
    partial = true
    truncated = !list || list.truncated || !!list.statusTruncated || !projects || projects.truncated
    if (list) registry.applyList(list.workspaces.filter(w => !removed.has(w.id)), projects?.projects ?? [])
    focused = registry.focus(context)
    const order = registry.hydrateOrder(ledger)
    for (const [id, state] of Object.entries(registry.statuses())) ledger.ensureFallback(id, state, Date.now())
    publish(true)
    ready()

    const queue = order.values()
    async function consume() {
      for (const workspaceId of queue) {
        if (stopped) return
        const runtime = registry.get(workspaceId)
        if (!runtime) continue
        const result = await host.call('agents.list', { workspaceId }).catch(() => null)
        if (stopped || removed.has(workspaceId)) continue
        if (!result) { truncated = true; continue }
        const agents = result.agents.filter(a => !changed.has(entryKeyFor(a) ?? ''))
        ledger.applyAgentList(workspaceId, agents, Date.now(), {
          demoteMissing: !ledger.sessionEntries(workspaceId).some(e => changed.has(e.key))
        })
        for (const agent of agents) {
          const key = entryKeyFor(agent)
          if (key) registry.remember({ key, workspaceListId: workspaceId, agent: agent.agent, title: agent.title, taskTitle: agent.task?.title })
        }
        runtime.hydrated = true
      }
    }
    await Promise.all(Array.from({ length: 4 }, consume))
    if (stopped) return
    if (!truncated) ledger.pruneExpired(Date.now())
    partial = false
    store.scheduleSave(saveNow)
    publish(true)
  }

  function refresh(cold = false) {
    hydrating ??= hydrate(cold).finally(() => { hydrating = undefined })
    return hydrating
  }

  const opening = new Set<string>()
  async function jump(key: string): Promise<JumpResult> {
    await initialized
    const entry = ledger.get(key)
    if (!entry) return { ok: false, reason: 'not_found' }
    const { state, finishedAt, workspaceListId, terminalId } = entry
    let hit = false
    opening.add(workspaceListId)
    try {
      if (terminalId) {
        const terminal = await host.call('terminal.focus', { terminalId }).catch(() => null)
        hit = terminal?.focused === true
      }
      if (!hit) {
        if (!registry.has(workspaceListId)) return { ok: false, reason: 'workspace_missing' }
        const opened = await host.call('workspace.open', { workspaceId: workspaceListId }).catch(() => null)
        if (!opened?.opened) return { ok: false, reason: 'open_failed' }
      }
    } finally {
      opening.delete(workspaceListId)
    }
    // A new result may have arrived while the host moved focus.
    const markedRead = state === 'finished_unseen' && ledger.get(entry.key) === entry && entry.finishedAt === finishedAt &&
      ledger.markRead(entry.key, Date.now())
    if (markedRead) await commit(true)
    return { ok: true, method: hit ? 'terminal' : 'workspace', ...(!hit && terminalId ? { fallback: true } : {}), markedRead }
  }

  let lastNeeds: string | undefined
  async function jumpNext(unreadOnly: boolean) {
    await initialized
    const t = strings(locale)
    if (partial) {
      const key = coldKeys.find(k => ledger.get(k)?.state === 'finished_unseen' || (!unreadOnly && ledger.get(k)?.state === 'needs_you'))
      return key ? jump(key) : t.syncingHint
    }
    const { buckets } = project(ledger.all(), defaultViewSpec(), registry.directory(), { locale, maxPerBucket: ledger.size })
    const needs = buckets.find(b => b.state === 'needs_you')?.items ?? []
    if (!unreadOnly && needs.length) {
      const next = needs[needs.findIndex(r => r.key === lastNeeds) + 1] ?? needs[0]
      lastNeeds = next.key
      return jump(next.key)
    }
    const unread = buckets.find(b => b.state === 'finished_unseen')?.items[0]
    return unread ? jump(unread.key) : t.empty
  }

  function markAll() {
    const { count } = ledger.markAllRead(Date.now())
    if (count) {
      clearTimeout(undoTimer)
      undoTimer = setTimeout(() => { ledger.undoSnapshot = null; publish() }, 60_000)
    }
    return commit({ count, undoable: ledger.canUndoMarkAll(Date.now()) })
  }

  let focusVersion = 0
  async function focusChanged(context: HostResult<'workspace.readContext'>) {
    const id = registry.focus(context)
    const previous = focused
    focused = id
    publish()
    if (previous === id) return
    const version = ++focusVersion
    if (!id || opening.has(id) || settings.autoReadOnFocus !== true || id !== registry.alias(context?.workspaceId) || !registry.has(id)) return
    const candidates = ledger.sessionEntries(id).filter(e => e.state === 'finished_unseen' && e.outcome === 'success')
    if (!candidates.length) return
    const before = new Map(candidates.map(e => [e.key, e.finishedAt]))
    const deadline = Date.now() + 5000
    const result = await host.call('agents.list', { workspaceId: id }).catch(() => null)
    if (stopped || Date.now() >= deadline || focused !== id || version !== focusVersion || settings.autoReadOnFocus !== true || result?.agents.length !== 1) return
    const [agent] = result.agents
    const key = entryKeyFor(agent)
    if (!key || agent.state !== 'done' || !before.has(key)) return
    const entry = ledger.get(key)
    if (entry?.outcome === 'success' && entry.finishedAt === before.get(key) &&
        agent.stateStartedAt <= (entry.finishedAt ?? 0) && ledger.markRead(key, Date.now(), 'focus')) eventChanged()
  }

  const subscriptions = [
    events.on('agent.status.changed', async ev => {
      await initialized
      if (stopped) return
      const workspaceListId = registry.alias(ev.workspaceId, ev.workspaceListId)
      if (!workspaceListId) return
      const entry = ledger.applyAgentStatus({ ...ev, workspaceListId, outcome: ev.mainAgent?.outcome,
        stateStartedAt: ev.mainAgent?.stateStartedAt }, Date.now())
      if (!entry) return
      if (hydrating) changed.add(entry.key)
      const prev = registry.session(entry.key)
      registry.remember({ ...prev, key: entry.key, workspaceListId, title: ev.title ?? prev?.title ?? null, agent: prev?.agent ?? null })
      eventChanged()
    }),
    events.on('workspace.changed', async ev => {
      await initialized
      if (!stopped) await focusChanged(ev.context)
    }),
    events.on('workspace.created', async ev => {
      registry.alias(ev.workspaceId, ev.workspaceListId)
      await hydrating
      if (!stopped) await refresh()
    }),
    events.on('workspace.removed', async ev => {
      await initialized
      if (stopped) return
      const id = registry.alias(ev.workspaceId, ev.workspaceListId)
      if (!id) return
      removed.add(id)
      registry.remove(id)
      ledger.removeWorkspace(id)
      eventChanged()
    }),
    orca.settings.onDidChange(async ({ key }) => {
      await initialized
      settings = await orca.settings.get().catch(() => settings)
      if (key === 'defaultView') view = { ...view, groupBy: settings.defaultView === 'project' ? 'project' : 'session' }
      eventChanged()
    }),
    panels.handle('console.sync', async input => {
      await initialized
      if (input?.locale && typeof input.locale === 'string' && locale !== input.locale) {
        locale = input.locale
        return publish()
      }
      return snapshot()
    }),
    panels.handle('console.setView', async patch => {
      await initialized
      view = normalizeView(patch, view)
      await saveNow()
      return publish()
    }),
    panels.handle('console.jump', ({ key }) => jump(key)),
    panels.handle('console.markRead', async ({ key }) => {
      await initialized
      return commit({ ok: ledger.markRead(key, Date.now()) })
    }),
    panels.handle('console.markAllRead', async () => { await initialized; return markAll() }),
    panels.handle('console.undoMarkAll', async () => {
      await initialized
      clearTimeout(undoTimer)
      return commit({ restored: ledger.undoMarkAll(Date.now()) })
    }),
    panels.handle('console.dismiss', async ({ key }) => {
      await initialized
      return commit({ ok: ledger.dismiss(key, Date.now()) })
    }),
    panels.handle('console.dismissAllNeeds', async () => {
      await initialized
      return commit({ count: ledger.dismissAllNeeds(Date.now()) })
    }),
    panels.handle('console.remove', async ({ key }) => {
      await initialized
      if (hydrating) changed.add(key)
      return commit({ ok: ledger.remove(key) })
    }),
    panels.handle('console.refresh', async () => { await refresh(); return { ok: !truncated } }),
    commands.register('fleet-console.jumpNext', () => jumpNext(false)),
    commands.register('fleet-console.jumpNextUnread', () => jumpNext(true)),
    commands.register('fleet-console.markAllRead', async () => { await initialized; return markAll() })
  ]
  stop = async () => {
    stopped = true
    clearTimeout(undoTimer)
    sync.dispose()
    for (const sub of subscriptions) sub.dispose()
    if (loaded && partial) await saveNow()
    await store.flush(saveNow)
  }
  void refresh(true).catch(() => { ready(); truncated = true; partial = false; publish(true) })
}
