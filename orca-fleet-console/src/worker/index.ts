import type { HostResult, JsonValue } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import type { JumpResult } from '../protocol'
import { strings } from '../core/i18n'
import { Ledger, entryKeyFor } from '../core/ledger'
import type { ConsoleSnapshot } from '../core/model'
import { jumpTarget, project } from '../core/project'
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
  const store = new LedgerStore(orca.storage, () => publish())
  const epoch = `${Date.now()}-${Math.random()}`
  let ledger = new Ledger()
  let settings: Record<string, JsonValue> = {}
  let registry = new WorkspaceRegistry(ledger)
  const confirmedMissing = new Set<string>()
  let context: HostResult<'workspace.readContext'> = null
  let locale = 'en'
  let focused: string | null = null
  let revision = 0
  let partial = true
  let truncated = false
  let stopped = false
  let loaded = false
  let historyTimer: ReturnType<typeof setTimeout> | undefined
  let nextHistory = 0
  let catalogTimer: ReturnType<typeof setTimeout> | undefined
  let nextCatalog = 0
  let undoTimer: ReturnType<typeof setTimeout> | undefined
  let ready!: () => void
  const initialized = new Promise<void>(resolve => { ready = resolve })
  let hydrating: Promise<void> | undefined
  const changed = new Set<string>()
  const removed = new Set<string>()
  const saveNow = () => store.saveNow(ledger, registry.directory().sessions)

  function snapshot(): ConsoleSnapshot {
    const generatedAt = Date.now()
    return {
      ...project(ledger.all(), registry.directory(), {
        locale, focusedWorkspaceId: focused, confirmedMissing,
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

  const history = () => host.call('agent.listSessions', { limit: 200 }).catch(() => null)

  function requestTitles() {
    if (historyTimer !== undefined) return
    const delay = nextHistory - Date.now()
    if (delay > 0) {
      historyTimer = setTimeout(() => { historyTimer = undefined; requestTitles() }, delay)
      return
    }
    nextHistory = Date.now() + 10_000
    void history().then(result => {
      if (stopped || !result) return
      registry.applyHistory(result)
      eventChanged()
    })
  }

  function scheduleCatalogSync() {
    if (stopped || hydrating || catalogTimer !== undefined) return
    const delay = nextCatalog - Date.now()
    if (delay > 0) {
      catalogTimer = setTimeout(() => { catalogTimer = undefined; scheduleCatalogSync() }, delay)
      return
    }
    nextCatalog = Date.now() + 5_000
    void refresh()
  }

  async function hydrate(cold: boolean) {
    clearTimeout(catalogTimer)
    catalogTimer = undefined
    changed.clear()
    removed.clear()
    confirmedMissing.clear()
    const [saved, prefs, projects, list, ctx] = await Promise.all([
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
      registry = new WorkspaceRegistry(ledger)
      for (const meta of saved.recent) {
        const entry = ledger.get(meta.key)
        if (entry) registry.remember({ ...meta, workspaceListId: entry.workspaceListId })
      }
    }
    loaded = true
    context = ctx
    partial = true
    truncated = !list || list.truncated || !!list.statusTruncated || !projects || projects.truncated
    if (list) {
      registry.applyList(list.workspaces.filter(w => !removed.has(w.id)), projects?.projects ?? [])
      for (const key of changed) {
        const entry = ledger.get(key)
        if (entry?.terminalId) registry.claim(entry)
      }
    }
    focused = registry.focus(context)
    const order = registry.hydrateOrder()
    for (const [id, state] of Object.entries(registry.statuses())) ledger.ensureFallback(id, state, Date.now())
    publish(true)
    ready()

    const queue = order.values()
    async function consume() {
      for (const workspaceId of queue) {
        if (stopped) return
        const runtime = registry.get(workspaceId)
        if (!runtime) continue
        const [result, terminals] = await Promise.all([
          host.call('agents.list', { workspaceId }).catch(() => null),
          runtime.status.terminalCount || (runtime.status.state && runtime.status.state !== 'inactive')
            ? host.call('terminal.list', { workspaceId }).catch(() => null) : null
        ])
        if (stopped || removed.has(workspaceId)) continue
        if (terminals?.truncated || (terminals === null && runtime.status.terminalCount)) truncated = true
        for (const t of terminals?.terminals ?? []) registry.bindTerminal(t.id, workspaceId)
        if (!result) { truncated = true; continue }
        for (const a of result.agents) {
          if (a.terminalId) registry.bindTerminal(a.terminalId, workspaceId)
          const previous = a.sessionId && ledger.get('s:' + a.sessionId)
          if (previous && !registry.has(previous.workspaceListId)) registry.alias(previous.workspaceListId, workspaceId)
        }
        const agents = result.agents.filter(a => !changed.has(entryKeyFor(a) ?? '') &&
          !(a.terminalId && changed.has(registry.owner(a.terminalId) ?? '')))
        ledger.applyAgentList(workspaceId, agents, Date.now(), {
          demoteMissing: !ledger.sessionEntries(workspaceId).some(e => changed.has(e.key))
        })
        for (const agent of result.agents) {
          const key = entryKeyFor(agent)
          if (!key) continue
          const e = ledger.get(key) ?? ledger.sessionEntries(workspaceId).find(e => agent.terminalId && e.terminalId === agent.terminalId)
          if (!e) continue
          if (agent.terminalId && !changed.has(e.key)) registry.claim(e)
          const prev = registry.session(e.key)
          registry.remember({ ...prev, key: e.key, workspaceListId: e.workspaceListId, agent: agent.agent ?? prev?.agent ?? null,
            title: (changed.has(e.key) && prev?.title) || agent.title, taskTitle: agent.task?.title })
        }
        runtime.hydrated = true
      }
    }
    clearTimeout(historyTimer)
    historyTimer = undefined
    const [sessions] = await Promise.all([history(), ...Array.from({ length: 4 }, consume)])
    if (stopped) return
    if (sessions) registry.applyHistory(sessions)
    focused = registry.focus(context)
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
    let entry = ledger.get(key)
    if (!entry) return { ok: false, reason: 'not_found' }
    let target = jumpTarget(entry, registry.directory())
    if (target === 'unresolved') {
      if (confirmedMissing.has(key)) return { ok: false, reason: 'workspace_missing' }
      await (hydrating ?? refresh())
      entry = ledger.get(key)
      if (!entry) return { ok: false, reason: 'not_found' }
      target = jumpTarget(entry, registry.directory())
      if (target === 'unresolved') return { ok: false, reason: 'workspace_missing' }
    }
    const { workspaceListId, state, finishedAt, terminalId } = entry
    let hit = false
    opening.add(workspaceListId)
    try {
      if (target === 'terminal' && terminalId) {
        const terminal = await host.call('terminal.focus', { terminalId }).catch(() => null)
        hit = terminal?.focused === true && entry.terminalId === terminalId
      }
      if (!hit) {
        const ids = registry.openIds(entry.workspaceListId)
        if (!ids.length) return { ok: false, reason: 'workspace_missing' }
        let opened = false
        for (const workspaceId of ids) {
          const result = await host.call('workspace.open', { workspaceId }).catch(() => null)
          if (result?.opened) { opened = true; break }
        }
        if (!opened) return { ok: false, reason: 'open_failed' }
      }
    } finally {
      opening.delete(workspaceListId)
    }
    // Opening a workspace does not prove the requested session is in view.
    const markedRead = (hit || key.startsWith('w:')) && state === 'finished_unseen' &&
      ledger.get(key) === entry && entry.state === state && entry.finishedAt === finishedAt && ledger.markRead(key, Date.now())
    if (markedRead) await commit(true)
    return { ok: true, method: hit ? 'terminal' : 'workspace', markedRead }
  }

  let lastNeeds: string | undefined
  async function jumpNext() {
    await initialized
    const { buckets } = project(ledger.all(), registry.directory(), { locale, maxPerBucket: ledger.size })
    for (const b of buckets) {
      if (b.id !== 'needs_you' && b.id !== 'finished_unseen') continue
      const rows = b.items.filter(r => r.target !== 'unresolved')
      if (!rows.length) continue
      if (b.id === 'finished_unseen') return jump(rows[0].key)
      const next = rows[rows.findIndex(r => r.key === lastNeeds) + 1] ?? rows[0]
      lastNeeds = next.key
      return jump(next.key)
    }
    return partial ? strings(locale).syncingHint : strings(locale).empty
  }

  function markAll() {
    const directory = registry.directory()
    const { count } = ledger.markAllRead(Date.now(), e => jumpTarget(e, directory) !== 'unresolved')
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
    if (id && !registry.has(id)) scheduleCatalogSync()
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
    if (!key || agent.state !== 'done' || !before.has(key) || !agent.terminalId ||
        !context?.terminals.some(t => t.id === agent.terminalId)) return
    const entry = ledger.get(key)
    if (entry?.outcome === 'success' && entry.terminalId === agent.terminalId && entry.finishedAt === before.get(key) &&
        agent.stateStartedAt <= (entry.finishedAt ?? 0) && ledger.markRead(key, Date.now(), 'focus')) eventChanged()
  }

  const subscriptions = [
    events.on('agent.status.changed', async ev => {
      await initialized
      if (stopped) return
      const workspaceListId = registry.resolve(ev.workspaceId, ev.workspaceListId, ev.terminalId, ev.sessionId)
      if (!workspaceListId) return
      const entry = ledger.applyAgentStatus({ ...ev, workspaceListId, outcome: ev.mainAgent?.outcome,
        stateStartedAt: ev.mainAgent?.stateStartedAt }, Date.now())
      if (!entry) return
      if (hydrating) changed.add(entry.key)
      confirmedMissing.delete(entry.key)
      if (ev.terminalId) registry.claim(entry)
      const prev = registry.session(entry.key)
      const meta = { ...prev, key: entry.key, workspaceListId, title: ev.title ?? prev?.title ?? null, agent: prev?.agent ?? null }
      registry.remember(meta)
      if (!registry.has(workspaceListId)) scheduleCatalogSync()
      if (entry.sessionId && !meta.historyTitle) requestTitles()
      eventChanged()
    }),
    events.on('workspace.changed', async ev => {
      await initialized
      if (!stopped) { context = ev.context; await focusChanged(context) }
    }),
    events.on('workspace.created', async ev => {
      await initialized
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
    orca.settings.onDidChange(async () => {
      await initialized
      settings = await orca.settings.get().catch(() => settings)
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
    panels.handle('console.jump', ({ key }) => jump(key)),
    panels.handle('console.markRead', async ({ key }) => {
      await initialized
      const e = ledger.get(key)
      if (!e || jumpTarget(e, registry.directory()) === 'unresolved') return { ok: false }
      return commit({ ok: ledger.markRead(key, Date.now()) })
    }),
    panels.handle('console.markAllRead', async () => { await initialized; return markAll() }),
    panels.handle('console.undoMarkAll', async () => {
      await initialized
      clearTimeout(undoTimer)
      return commit({ restored: ledger.undoMarkAll(Date.now()) })
    }),
    panels.handle('console.remove', async ({ key }) => {
      await initialized
      const e = ledger.get(key)
      if (!e || partial || truncated || !confirmedMissing.has(key) ||
          jumpTarget(e, registry.directory()) !== 'unresolved') return { ok: false }
      confirmedMissing.delete(key)
      return commit({ ok: ledger.remove(key) })
    }),
    panels.handle('console.refresh', async () => {
      await initialized
      if (hydrating) await hydrating
      const before = registry.directory()
      const missing = ledger.all().filter(e => jumpTarget(e, before) === 'unresolved')
      await refresh()
      if (!truncated) {
        const after = registry.directory()
        for (const { key } of missing) {
          const e = ledger.get(key)
          if (e && !changed.has(key) && jumpTarget(e, after) === 'unresolved') confirmedMissing.add(key)
        }
        publish(true)
      }
      return { ok: !truncated }
    }),
    commands.register('fleet-console.jumpNext', jumpNext),
    commands.register('fleet-console.markAllRead', async () => { await initialized; return markAll() })
  ]
  stop = async () => {
    stopped = true
    clearTimeout(historyTimer)
    clearTimeout(catalogTimer)
    clearTimeout(undoTimer)
    sync.dispose()
    for (const sub of subscriptions) sub.dispose()
    if (loaded && partial) await saveNow()
    await store.flush(saveNow)
  }
  void refresh(true).catch(() => { ready(); truncated = true; partial = false; publish(true) })
}
