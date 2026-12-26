import type { OrcaWorkerApi, PluginEvents, PluginHooks } from 'orca/worker'
import '../protocol'
import { defaults, waiting, type Scope, type Settings } from '../core/model'
import { Collector } from './collector'
import { ContextRegistry } from './context'
import { TraceStore } from './store'
import { TraceSync } from './sync'
import { Checkpoints } from './checkpoint'
import { demoData } from './demo'
import { Transcripts, type TranscriptRoots } from './transcript'

function bound<T>(promise: Promise<T>, ms = 2500): Promise<T | null> {
  return Promise.race([
    promise.catch(() => null),
    new Promise<null>(resolve => {
      const timer = setTimeout(() => resolve(null), ms)
      ;(timer as { unref?: () => void }).unref?.()
    })
  ])
}

type Event =
  | { kind: 'before' | 'after'; at: number; data: PluginHooks['agent.tool.after']['event'] }
  | { kind: 'prompt'; terminalId: string }
  | { kind: 'status'; data: PluginEvents['agent.status.changed'] }
  | { kind: 'workspace'; data: PluginEvents['workspace.changed'] }

export class ActivityTraceRuntime {
  readonly store = new TraceStore()
  readonly contexts = new ContextRegistry((a,b) => this.store.rekey(a,b), key => this.store.retire(key))
  readonly collector: Collector<Event>
  readonly sync: TraceSync
  readonly ready: Promise<void>
  private checkpoints: Checkpoints
  private settings = defaults
  private storageError = false
  private demo?: ReturnType<typeof demoData>
  private lastBadge = ''
  private saveTimer?: ReturnType<typeof setTimeout>
  private closed = false
  private refreshId = 0
  private initialContext?: string
  private settingsId = 0

  private transcripts: Transcripts
  private pollTimer?: ReturnType<typeof setInterval>
  private polling?: Promise<void>
  private pollGeneration = 0
  private loadingSettings = false
  private nextAgentLookup = new Map<string, number>()

  constructor(private orca: OrcaWorkerApi, roots: Partial<TranscriptRoots> = {}) {
    this.transcripts = new Transcripts(this.store, roots)
    this.sync = new TraceSync(() => this.snapshot(), (cursor, delta) => {
      try {
        if (delta) orca.panels.post('trace.delta', delta)
        else orca.panels.post('trace.invalidate', cursor)
      } catch { orca.log('Trace notification unavailable') }
      this.badge()
    })
    this.checkpoints = new Checkpoints(orca.storage, failed => {
      if (this.storageError !== failed && !this.closed) { this.storageError = failed; this.sync.mark() }
    })
    this.ready = this.start().catch(() => orca.log('Trace started with limited context'))
    this.collector = new Collector(event => this.consume(event), 1024, this.ready)
    this.pollTimer = setInterval(() => { void this.pollTranscripts() }, 1000)
    ;(this.pollTimer as { unref?: () => void }).unref?.()
  }
  private async start() {
    const [saved, ctx] = await Promise.all([this.checkpoints.load(),
      bound(this.orca.host.call('workspace.readContext', undefined)), this.loadSettings()])
    for (const stream of saved) {
      const identity = { ...stream, paneKey: stream.paneKey ?? undefined }
      const context = this.contexts.resolve(identity)
      this.store.restore(context, stream)
    }
    this.contexts.focus(ctx)
    this.initialContext = this.contextKey(ctx)
    await this.refresh()
    this.sync.mark()
    this.badge()
  }
  private async loadSettings() {
    const id = ++this.settingsId
    this.loadingSettings = true
    this.pollGeneration++
    const s: Record<string, unknown> = await this.orca.settings.get().catch(() => ({ transcripts: false }))
    if (id !== this.settingsId || this.closed) return
    this.loadingSettings = false
    this.settings = {
      transcripts: s.transcripts !== false,
      scope: s.scope === 'all' ? 'all' : 'focused', density: s.density === 'standard' ? 'standard' : 'compact',
      strength: s.strength === 'dim' || s.strength === 'soft' || s.strength === 'faded' ? s.strength : 'full',
      loader: s.loader === 'matrix' || s.loader === 'orb' || s.loader === 'snake' || s.loader === 'sparkle' ? s.loader : 'spinner',
      fold: s.fold !== false, foldFailed: s.foldFailed === true, statusBar: s.statusBar !== false
    }
  }
  private async refresh() {
    const id = ++this.refreshId, host = this.orca.host
    const list = await bound(host.call('workspace.list', { includeStatus: true }))
    if (id !== this.refreshId || this.closed) return
    if (list?.workspaces) this.contexts.catalog(list.workspaces)
    const focused = this.contexts.canonical(this.contexts.focused)
    const active = (list?.workspaces ?? []).filter(w => w.id === focused || w.status?.terminalCount ||
      (w.status && w.status.state !== 'inactive'))
    const remote = new Set(active.filter(w => w.hostId && w.hostId !== 'local').map(w => w.id))
    const ids = [...new Set([...(focused ? [focused] : []), ...active.map(w => w.id)])]
    // Bound host concurrency. SSH terminals may be listed before their first
    // agent status; even a hook without workspaceId must stay status-only.
    for (let start = 0; start < ids.length; start += 4) {
      if (id !== this.refreshId || this.closed) return
      await Promise.all(ids.slice(start, start + 4).map(async workspaceId => {
        const [result, terminals] = await Promise.all([
          bound(host.call('agents.list', { workspaceId })),
          remote.has(workspaceId) ? bound(host.call('terminal.list', { workspaceId })) : null
        ])
        if (id !== this.refreshId || this.closed) return
        for (const t of terminals?.terminals ?? []) this.contexts.bindTerminal(t.id, workspaceId)
        for (const a of result?.agents ?? []) {
          if (!a.terminalId && !a.sessionId) continue
          if (a.terminalId) this.contexts.bindTerminal(a.terminalId, workspaceId)
          const ctx = this.contexts.resolve({ ...a, workspaceId })
          this.store.status(ctx, a.state, a.stateStartedAt, a.agent, true)
        }
      }))
    }
  }
  private contextKey(ctx: PluginEvents['workspace.changed']['context']) {
    return JSON.stringify([ctx?.workspaceId, ctx?.branch, ctx?.displayName, ctx?.terminals.map(t => t.id)])
  }
  private consume(e: Event) {
    if (e.kind === 'workspace') {
      // Orca replays the current context on subscription. Avoid a second scan
      // of every active workspace if startup already read that same context.
      const initial = this.initialContext
      this.initialContext = undefined
      if (initial === this.contextKey(e.data.context)) return
      this.contexts.focus(e.data.context)
      void this.refresh().then(() => { if (!this.closed) this.sync.mark() })
    } else if (e.kind === 'prompt') {
      this.store.prompt(this.contexts.resolve({ terminalId: e.terminalId }))
    } else if (e.kind === 'status') {
      const ctx = this.contexts.resolve(e.data)
      this.store.status(ctx, e.data.state, e.data.receivedAt || Date.now())
    } else this.store.tool(this.contexts.resolve(e.data), e.kind, e.data, e.at)
    this.changed()
  }
  private changed() {
    if (this.closed) return
    this.sync.mark()
    this.saveTimer ??= setTimeout(() => { this.saveTimer = undefined; void this.checkpoints.save(this.store.view(true)) }, 1200)
  }
  // A terminal or structured session's first status may arrive after startup
  // with a session ID but no agent kind. Resolve it via agents.list; never guess from paneKey.
  private async identifyAgents(enabled: () => boolean) {
    const now = Date.now()
    const unknown = this.store.sources().filter(s => !s.agent && s.workspaceId && (this.nextAgentLookup.get(s.key) ?? 0) <= now)
    if (!unknown.length) return
    for (const s of unknown) this.nextAgentLookup.set(s.key, now + 5000)
    for (const workspaceId of new Set(unknown.map(s => s.workspaceId!))) {
      if (!enabled()) return
      const list = await this.orca.host.call('agents.list', { workspaceId }).catch(() => null)
      if (!enabled()) return
      for (const a of list?.agents ?? []) {
        const s = unknown.find(s => s.workspaceId === workspaceId &&
          ((s.sessionId && s.sessionId === a.sessionId) || (s.terminalId && s.terminalId === a.terminalId)))
        if (s && a.agent && this.store.identify(s.key, a.agent)) {
          this.nextAgentLookup.delete(s.key)
          this.sync.mark()
        }
      }
    }
  }
  async pollTranscripts() {
    if (this.polling) return this.polling
    const generation = this.pollGeneration
    const enabled = () => generation === this.pollGeneration && !this.closed && !this.demo && !this.loadingSettings && this.settings.transcripts
    if (!enabled()) return
    this.polling = this.settled().then(async () => {
      if (enabled()) await this.identifyAgents(enabled)
      if (enabled()) await this.transcripts.poll(enabled, () => this.changed())
    }).catch(() => this.orca.log('Transcript poll unavailable')).finally(() => { this.polling = undefined })
    return this.polling
  }
  snapshot() {
    const focused = this.contexts.canonical(this.contexts.focused)
    const streams = this.demo?.streams ?? this.store.view().filter(s => this.settings.scope === 'all' ||
      (!!focused && this.contexts.canonical(s.workspaceId) === focused))
    return { settings: this.settings, demo: !!this.demo, streams,
      health: { droppedEvents: this.collector.droppedEvents, truncated: false, storageError: this.storageError } }
  }
  private badge() {
    const { streams, settings, demo } = this.snapshot()
    const asks = streams.filter(s => waiting(s.state)).length
    const active = streams.filter(s => s.state === 'working').length
    const text = `${demo ? 'Demo' : 'Trace'}  ▶ ${active}  ◇ ${asks}`
    const sig = `${text}:${settings.statusBar}`
    if (this.lastBadge === sig) return
    this.lastBadge = sig
    void this.orca.host.call('statusBar.update', { id: 'activity-trace', text, visible: settings.statusBar,
      tone: asks ? 'warning' : active ? 'accent' : 'neutral', tooltip: `Activity Trace · ${active} working · ${asks} waiting` })
      .catch(() => { this.lastBadge = '' })
  }
  private async settled() { await this.ready; await this.collector.idle() }
  async setScope(scope: Scope) {
    await this.ready
    const value = scope === 'all' ? 'all' : 'focused'
    await this.orca.settings.set('scope', value)
    this.settings = { ...this.settings, scope: value }
    this.sync.mark()
    return this.settings.scope
  }
  setDemo(on: boolean) {
    this.pollGeneration++
    this.demo = on ? this.demo ?? demoData() : undefined
    this.sync.mark()
    return !!this.demo
  }
  async reset() {
    await this.settled()
    this.demo = undefined
    this.pollGeneration++
    this.refreshId++
    this.store.clear()
    this.nextAgentLookup.clear()
    this.transcripts.reset()
    this.collector.droppedEvents = 0
    this.sync.forget()
    await this.checkpoints.save([])
    return null
  }
  async focus(key: string) {
    await this.settled()
    const s = this.snapshot().streams.find(x => x.key === key)
    if (this.demo || !s?.terminalId || !this.contexts.current(s)) return { focused: false }
    return this.orca.host.call('terminal.focus', { terminalId: s.terminalId }).catch(() => ({ focused: false }))
  }
  register() {
    const { hooks, events, settings, panels, commands } = this.orca
    hooks.on('agent.tool.before', data => { this.collector.push({ kind: 'before', data, at: Date.now() }) })
    hooks.on('agent.tool.after', data => { this.collector.push({ kind: 'after', data, at: Date.now() }, true) })
    hooks.on('agent.prompt.before', e => { this.collector.push({ kind: 'prompt', terminalId: e.terminalId }) })
    events.on('agent.status.changed', data => { this.collector.push({ kind: 'status', data }, true) })
    events.on('workspace.changed', data => { this.collector.push({ kind: 'workspace', data }, true) })
    settings.onDidChange(() => { void this.loadSettings().then(() => { if (!this.closed) this.sync.mark() }) })
    panels.handle('trace.sync', async cursor => { await this.settled(); return this.sync.sync(cursor) })
    panels.handle('trace.detail', async ({ id }) => {
      await this.settled()
      if (this.demo) return this.demo.details.get(id) ?? null
      return this.snapshot().streams.some(s => s.rows.some(r => r.id === id)) ? this.store.detail(id) : null
    })
    panels.handle('trace.focus', ({ key }) => this.focus(key))
    panels.handle('trace.setScope', ({ scope }) => this.setScope(scope))
    panels.handle('trace.setDemo', ({ on }) => this.setDemo(on === true))
    panels.handle('trace.reset', () => this.reset())
    commands.register('activity-trace.scope', async () => { await this.ready; return this.setScope(this.settings.scope === 'all' ? 'focused' : 'all') })
    commands.register('activity-trace.demo', () => this.setDemo(!this.demo))
    commands.register('activity-trace.reset', () => this.reset())
  }
  async stop() {
    clearInterval(this.pollTimer)
    this.pollGeneration++
    await this.settled()
    this.closed = true
    await this.polling
    clearTimeout(this.saveTimer)
    this.sync.stop()
    await this.checkpoints.save(this.store.view(true))
  }
}

let runtime: ActivityTraceRuntime | undefined
export default function activate(orca: OrcaWorkerApi) {
  runtime = new ActivityTraceRuntime(orca)
  runtime.register()
}
export async function deactivate() {
  const instance = runtime
  runtime = undefined
  await instance?.stop()
}
