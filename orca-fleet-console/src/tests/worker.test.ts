import { assert, hostError, mockHost, mountWorker, test, type MockHostOptions, type TestWorker } from 'orca/testing'
import { Ledger } from '../core/ledger'
import { SnapshotSync } from '../worker/sync'
import type { ConsoleSnapshot, LedgerEntry } from '../core/model'
import * as worker from '../worker/index'
import { LedgerStore, migrateLedger, trimToFit, utf8Bytes } from '../worker/storage'

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const ws = { id: 'canonical', kind: 'folder', name: 'Studio', path: '/studio', branch: null, hostId: null,
  status: { state: 'active', terminalCount: 1, unread: false, lastActivityAt: 1 } }
const agent = { sessionId: 'one', terminalId: 't', agent: 'Pi', title: 'Current task', state: 'done', stateStartedAt: 10 }
const ev = { workspaceListId: ws.id, workspaceId: 'raw', paneKey: 'pane', sessionId: 'one', terminalId: 't', receivedAt: 10 }
const context = { workspaceId: 'raw', displayName: 'Studio', branch: '', terminals: [{ id: 't' }] }
const old = { kind: 'agent', key: 's:old', workspaceListId: ws.id, state: 'acknowledged', firstSeenAt: 1, acknowledgedAt: 1 }
const results = {
  'workspace.list': { workspaces: [ws], truncated: false }, 'workspace.readContext': null,
  'project.list': { projects: [], truncated: false }, 'agents.list': { agents: [] },
  'terminal.focus': { focused: true }, 'workspace.open': { opened: true }, 'statusBar.update': { ok: true }
}
const fail = () => { throw hostError('action_failed') }
function host(options: MockHostOptions = {}) {
  return mockHost({ ...options, results: { ...results, ...options.results } })
}
const saved = (w: TestWorker) => migrateLedger(w.host.data().storage.ledger)
const posts = (w: TestWorker) => w.posts.filter(p => p.event === 'console.update').map(p => p.payload as ConsoleSnapshot)
const emit = (w: TestWorker, outcome: 'success' | 'failure' | 'unconfirmed' = 'success') =>
  w.emit('agent.status.changed', { ...ev, state: 'done', mainAgent: { state: 'done', outcome, stateStartedAt: 10 } })

async function run(options: MockHostOptions, check: (w: TestWorker) => Promise<void>) {
  const w = await mountWorker(worker, { host: host(options) })
  try {
    await w.request('console.sync')
    await wait(0)
    assert.equal(posts(w).at(-1)?.partial, false)
    await check(w)
    assert.deepEqual(w.refusals, [])
  } finally { await w.deactivate() }
}

test('two phases publish before slow agent responses; ledger first, active then terminal, four in flight', async () => {
  let running = 0
  let maximum = 0
  const list = ['a', 'b', 'c', 'd', 'e', 'canonical'].map(id => ({ ...ws, id, status: { ...ws.status, unread: id === 'd' } }))
  const h = host({ storage: { ledger: { entries: [{ ...old, key: 's:one', state: 'finished_unseen', finishedAt: 1, terminalId: 't' }] } },
    results: { 'workspace.list': { workspaces: list, truncated: false }, 'agents.list': async () => {
      maximum = Math.max(++running, maximum)
      await wait(10)
      running--
      return { agents: [] }
    } } })
  const w = await mountWorker(worker, { host: h })
  try {
    const [first] = await Promise.all([w.request('console.sync'), w.command('fleet-console.jumpNextUnread')])
    assert(first.partial)
    assert.equal(first.counts.unread, 2)
    assert.deepEqual(h.callsOf('workspace.list'), [{ includeStatus: true }])
    assert.deepEqual(h.callsOf('agents.list'), ['canonical', 'd', 'a', 'b', 'c', 'e'].map(workspaceId => ({ workspaceId })))
    assert.equal(maximum, 4)
    assert.equal(saved(w).entries[0].readBy, 'user')
    await wait(30)
    assert.deepEqual(posts(w).map(s => s.partial), [true, false])
    assert.equal(posts(w)[1].hydratedWorkspaces, 6)
    assert.equal(h.callsOf('statusBar.update').length, 2)
  } finally { await w.deactivate() }
})

test('a retained panel can mark a saved result read before its first sync', async () => {
  const h = host({ storage: { ledger: { entries: [{ ...old, key: 's:one', state: 'finished_unseen', finishedAt: 10 }] } } })
  const w = await mountWorker(worker, { host: h })
  try {
    assert.deepEqual(await w.request('console.markRead', { key: 's:one' }), { ok: true })
    assert.equal(saved(w).entries[0].readBy, 'user')
  } finally { await w.deactivate() }
})

test('a new completion during terminal focus stays unread', () => run({}, async w => {
  await emit(w)
  w.host.respond('terminal.focus', async () => { await wait(20); return { focused: true } })
  const jumping = w.request('console.jump', { key: 's:one' })
  await wait(0)
  assert.equal(w.host.callsOf('terminal.focus').length, 1)
  await w.emit('agent.status.changed', { ...ev, state: 'done', receivedAt: 55 })
  assert.deepEqual(await jumping, { ok: true, method: 'terminal', markedRead: false })
  assert.equal((await w.request('console.sync')).counts.unread, 1)
}))

test('hydration enriches titles, promotes a workspace fallback and keeps an explicit read after restart', async () => {
  const h = host({ results: { 'workspace.list': { truncated: false, workspaces: [{ ...ws, status: { ...ws.status, unread: true } }] },
    'agents.list': { agents: [agent] } } })
  for (let i = 0; i < 2; i++) {
    const w = await mountWorker(worker, { host: h })
    try {
      await w.request('console.sync')
      await wait(0)
      const s = await w.request('console.sync')
      assert.equal(s.counts.total, 1)
      assert.equal(s.counts.unread, 1 - i)
      assert.equal(s.buckets[0].items[0].title, agent.title)
      if (!i) await w.request('console.markRead', { key: 's:one' })
      assert(!JSON.stringify(h.data().storage.ledger).includes(agent.title))
    } finally { await w.deactivate() }
  }
})

for (const [name, focus] of [['throws', fail], ['returns false', { focused: false }]] as const) {
  test(`terminal.focus ${name}: workspace.open uses list id, reads immediately and removal accepts alias`, () =>
    run({ results: { 'terminal.focus': focus } }, async w => {
      await emit(w)
      assert.deepEqual(await w.request('console.jump', { key: 's:one' }), { ok: true, method: 'workspace', fallback: true, markedRead: true })
      assert.deepEqual(w.host.callsOf('workspace.open'), [{ workspaceId: ws.id }])
      assert.equal(saved(w).entries[0].readBy, 'user')
      await w.emit('workspace.removed', { workspaceId: 'raw', kind: 'folder', path: '/studio' })
      assert.equal((await w.request('console.sync')).counts.total, 0)
    }))
}

test('double failure or missing workspace never consumes the result', () => run({ results: { 'terminal.focus': fail, 'workspace.open': fail } }, async w => {
  await emit(w, 'failure')
  assert.deepEqual(await w.request('console.jump', { key: 's:one' }), { ok: false, reason: 'open_failed' })
  await w.emit('agent.status.changed', { ...ev, workspaceListId: 'gone', sessionId: 'gone', state: 'done' })
  assert.deepEqual(await w.request('console.jump', { key: 's:gone' }), { ok: false, reason: 'workspace_missing' })
  assert.equal((await w.request('console.sync')).counts.unread, 2)
}))

test('next prioritizes waiting without dismissing it, unread command reads the failure first', () => run({}, async w => {
  await emit(w, 'failure')
  await w.emit('agent.status.changed', { ...ev, terminalId: 'b', sessionId: 'b', state: 'waiting' })
  await w.emit('agent.status.changed', { ...ev, terminalId: 'c', sessionId: 'c', state: 'done', receivedAt: 50 })
  await w.command('fleet-console.jumpNext')
  await w.command('fleet-console.jumpNextUnread')
  assert.deepEqual(w.host.callsOf('terminal.focus'), [{ terminalId: 'b' }, { terminalId: 't' }])
  assert.equal(w.host.callsOf('workspace.open').length, 0)
  assert.equal(saved(w).entries.find(e => e.key === 's:b')?.state, 'needs_you')
  assert.equal(saved(w).entries.find(e => e.key === 's:one')?.readBy, 'user')
}))

test('auto-read is off by default and never triggered by done in an already focused workspace', () => run({}, async w => {
  await emit(w)
  w.host.respond('agents.list', { agents: [agent] })
  await w.emit('workspace.changed', { context })
  await emit(w)
  assert.equal((await w.request('console.sync')).counts.unread, 1)
  assert.equal(w.host.callsOf('agents.list').length, 1)
}))

test('auto-read requires a fresh single matching successful agent; excludes failed calls, multiple, wrong identity and other outcomes', () =>
  run({ settings: { autoReadOnFocus: true } }, async w => {
    async function enter(result: unknown) {
      await w.emit('workspace.changed', { context: null })
      w.host.respond('agents.list', result)
      await w.emit('workspace.changed', { context })
      return (await w.request('console.sync')).counts
    }
    await emit(w)
    for (const result of [fail, { agents: [agent, agent] }, { agents: [{ ...agent, sessionId: 'other' }] }]) {
      assert.equal((await enter(result)).unread, 1)
    }
    for (const outcome of ['failure', 'unconfirmed'] as const) {
      await emit(w, outcome)
      assert.equal((await enter({ agents: [agent] })).unread, 1)
    }
    await w.emit('agent.status.changed', { ...ev, state: 'blocked' })
    assert.equal((await enter({ agents: [agent] })).needsYou, 1)
    await emit(w)
    assert.equal((await enter({ agents: [agent] })).unread, 0)
    await w.request('console.setView', { groupBy: 'project' })
    assert.equal(saved(w).entries[0].readBy, 'focus')
  }))

test('each explicit action updates storage before its response, undo is memory-only', () => run({}, async w => {
  const key = 's:one'
  await emit(w)
  await w.request('console.markRead', { key })
  assert.equal(saved(w).entries[0].state, 'acknowledged')
  await emit(w)
  await w.command('fleet-console.markAllRead')
  assert.equal(saved(w).entries[0].state, 'acknowledged')
  assert(!JSON.stringify(w.host.data().storage.ledger).includes('expiresAt'))
  await w.request('console.undoMarkAll')
  assert.equal(saved(w).entries[0].state, 'finished_unseen')
  await w.request('console.dismiss', { key })
  assert.equal(saved(w).entries[0].state, 'acknowledged')
  await w.emit('agent.status.changed', { ...ev, state: 'waiting' })
  await w.request('console.dismissAllNeeds')
  assert.equal(saved(w).entries[0].state, 'acknowledged')
  await w.request('console.remove', { key })
  assert.deepEqual(saved(w).entries, [])
  await w.request('console.setView', { groupBy: 'project' })
  assert.equal(saved(w).view.groupBy, 'project')
}))

test('truncated, statusTruncated, list error or failed agent request inhibit pruning; complete list prunes', async () => {
  for (const list of [{ ...results['workspace.list'], truncated: true }, { ...results['workspace.list'], statusTruncated: true }, fail, null, results['workspace.list']]) {
    await run({ storage: { ledger: { entries: [old] } }, results: list ? { 'workspace.list': list } : { 'agents.list': fail } }, async w => {
      const s = await w.request('console.sync')
      const incomplete = list !== results['workspace.list']
      assert.equal(s.truncated, incomplete)
      assert.equal(s.counts.recent, Number(incomplete))
    })
  }
})

test('checkpoint preserves the unseen result of an in-flight continuation without mutating live state', async () => {
  const ledger = new Ledger()
  ledger.applyAgentStatus({ ...ev, state: 'done', outcome: 'failure' }, 10)
  ledger.applyAgentStatus({ ...ev, state: 'working', receivedAt: 11 }, 11)
  const data = new Map<string, unknown>()
  const store = new LedgerStore({ async get(key) { return data.get(key) }, async set(key, value) { data.set(key, value) } })
  const view = migrateLedger({ view: { collapsed: ['project:Private display name', 'running'] } }).view
  await store.saveNow(ledger, view, {})
  assert.equal(ledger.get('s:one')?.state, 'running')
  const saved = await store.load()
  assert.deepEqual(saved.view.collapsed, ['running'])
  assert.equal(saved.entries[0].state, 'finished_unseen')
  assert.equal(saved.entries[0].outcome, 'failure')
  assert.equal(saved.entries[0].finishedAt, 10)
})

test('220 KiB trims oldest acknowledgements only; migration strips display strings and unknown fields', () => {
  const entries = Array.from({ length: 100 }, (_, i) => ({ ...old, key: `s:${i}`, terminalId: '界'.repeat(1000), acknowledgedAt: i, title: 'private' }))
  const shape = migrateLedger({ entries: [...entries, { ...old, key: 's:x', state: 'needs_you' }, { ...old, key: 's:y', state: 'finished_unseen' }, null] })
  const trimmed = trimToFit(shape)
  assert(trimmed.trimmed > 0)
  assert(utf8Bytes(JSON.stringify(trimmed.shape)) <= 220 * 1024)
  assert.equal(trimmed.shape.entries[0].acknowledgedAt, trimmed.trimmed)
  assert.deepEqual(trimmed.shape.entries.slice(-2).map(e => e.key), ['s:x', 's:y'])
  assert(!JSON.stringify(trimmed.shape).includes('private'))
})

test('oversize attention alone pauses storage and preserves memory; >200KiB posts invalidate', () => run({}, async w => {
  const key = `s:${'界'.repeat(76000)}`
  const item: LedgerEntry = { ...old, kind: 'agent', state: 'needs_you', key }
  const shape = trimToFit(migrateLedger({ entries: [item] }))
  assert.equal(shape.trimmed, 0)
  assert(utf8Bytes(JSON.stringify(shape.shape)) > 220 * 1024)
  let writes = 0
  const store = new LedgerStore({ async get() {}, async set() { writes++ } })
  await store.saveNow(Ledger.fromEntries([item]), shape.shape.view, {})
  assert(store.degraded)
  assert.equal(writes, 0)
  let invalid = false
  const publisher = new SnapshotSync({ update: () => assert.fail(), invalidate: () => { invalid = true } })
  publisher.flushNow({ ...await w.request('console.sync'), epoch: key })
  assert(invalid)
}))

test('150ms merges events into one update; idle badge hides, failure and waiting set tones; deactivate flushes', async () => {
  const h = host({ settings: { hideIdleStatusBar: true } })
  const w = await mountWorker(worker, { host: h })
  const status = () => h.callsOf('statusBar.update').at(-1) as { visible: boolean; text: string; tone: string }
  try {
    await w.request('console.sync')
    await wait(0)
    assert(!status().visible)
    const n = w.posts.length
    await emit(w)
    await emit(w, 'failure')
    assert.equal(w.posts.length, n)
    await wait(185)
    assert.equal(w.posts.length, n + 1)
    assert.equal(status().tone, 'danger')
    assert(status().visible && status().text.length <= 64)
    await w.emit('agent.status.changed', { ...ev, state: 'waiting' })
    await wait(185)
    assert.equal(status().tone, 'warning')
    assert.equal(h.data().storage.ledger, undefined)
  } finally { await w.deactivate() }
  assert.equal(saved(w).entries[0].state, 'needs_you')
})
