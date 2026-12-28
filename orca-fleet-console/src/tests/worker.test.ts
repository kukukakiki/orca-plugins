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
  'terminal.list': { terminals: [], truncated: false },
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
    const [first] = await Promise.all([w.request('console.sync'), w.command('fleet-console.jumpNext')])
    assert(first.partial)
    assert.equal(first.counts.unread, 2)
    assert.deepEqual(h.callsOf('workspace.list'), [{ includeStatus: true }])
    assert.deepEqual(h.callsOf('agents.list'), ['canonical', 'd', 'a', 'b', 'c', 'e'].map(workspaceId => ({ workspaceId })))
    assert.equal(maximum, 4)
    assert.equal(h.callsOf('terminal.focus').length, 0)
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
  test(`terminal.focus ${name}: workspace.open uses list id, keeps unread and removal accepts alias`, () =>
    run({ results: { 'terminal.focus': focus } }, async w => {
      await emit(w)
      assert.deepEqual(await w.request('console.jump', { key: 's:one' }), { ok: true, method: 'workspace', markedRead: false })
      assert.deepEqual(w.host.callsOf('workspace.open'), [{ workspaceId: ws.id }])
      assert.equal((await w.request('console.sync')).counts.unread, 1)
      await w.emit('workspace.removed', { workspaceId: 'raw', kind: 'folder', path: '/studio' })
      assert.equal((await w.request('console.sync')).counts.total, 0)
    }))
}

test('double failure or missing workspace never consumes the result', () => run({ results: { 'terminal.focus': fail, 'workspace.open': fail } }, async w => {
  await emit(w, 'failure')
  assert.deepEqual(await w.request('console.jump', { key: 's:one' }), { ok: false, reason: 'open_failed' })
  await w.emit('agent.status.changed', { workspaceId: null, workspaceListId: 'gone', paneKey: 'other', sessionId: 'gone', receivedAt: 1, state: 'done' })
  assert.deepEqual(await w.request('console.jump', { key: 's:gone' }), { ok: false, reason: 'workspace_missing' })
  assert.equal((await w.request('console.sync')).counts.unread, 2)
}))

test('next prioritizes waiting, then reads the failure after manual acknowledgement', () => run({}, async w => {
  await emit(w, 'failure')
  await w.emit('agent.status.changed', { ...ev, terminalId: 'b', sessionId: 'b', state: 'waiting' })
  await w.emit('agent.status.changed', { ...ev, terminalId: 'c', sessionId: 'c', state: 'done', receivedAt: 50 })
  await w.command('fleet-console.jumpNext')
  assert.equal((await w.request('console.sync')).counts.needsYou, 1)
  await w.request('console.markRead', { key: 's:b' })
  await w.command('fleet-console.jumpNext')
  assert.deepEqual(w.host.callsOf('terminal.focus'), [{ terminalId: 'b' }, { terminalId: 't' }])
  assert.equal(w.host.callsOf('workspace.open').length, 0)
  assert.equal(saved(w).entries.find(e => e.key === 's:b')?.state, 'acknowledged')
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
    assert.equal((await w.request('console.sync')).counts.recent, 1)
    await w.request('console.markAllRead')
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
  await w.emit('agent.status.changed', { ...ev, state: 'waiting' })
  await w.request('console.markRead', { key })
  assert.equal(saved(w).entries[0].state, 'acknowledged')
  assert.deepEqual(await w.request('console.remove', { key }), { ok: false })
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
  await store.saveNow(ledger, {})
  assert.equal(ledger.get('s:one')?.state, 'running')
  const saved = await store.load()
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
  await store.saveNow(Ledger.fromEntries([item]), {})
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

const historical = { sessionId: 'one', title: 'History only title', agent: 'History agent', branch: 'feature',
  workspaceId: ws.id, hostId: 'local', createdAt: null, updatedAt: 1, messageCount: 1, totalTokens: 10, running: false }
const history = { sessions: [historical], truncated: false }

test('history fills metadata by session ID; task title wins and unmatched titles stay private', () =>
  run({ results: { 'agents.list': { agents: [{ ...agent, title: ws.name, agent: null }, { ...agent, sessionId: 'two', terminalId: 'b', task: { title: 'Task' } }] },
    'agent.listSessions': { truncated: false, sessions: [historical, { ...historical, sessionId: 'two' }, { ...historical, sessionId: 'none', title: 'private' }] } }
  }, async w => {
    assert.deepEqual(w.host.refusals, [])
    assert.deepEqual(w.host.callsOf('agent.listSessions'), [{ limit: 200 }])
    const snapshot = await w.request('console.sync')
    const [first, second] = snapshot.buckets[0].items
    assert.deepEqual([first.title, first.agent, first.branch], [historical.title, historical.agent, historical.branch])
    assert.deepEqual([second.title, second.agent], ['Task', agent.agent])
    assert(!JSON.stringify(snapshot).includes('private'))
    await w.request('console.markAllRead')
    for (const label of [historical.title, historical.agent, historical.branch, agent.title])
      assert(!JSON.stringify(w.host.data().storage.ledger).includes(label))
    assert(JSON.stringify(w.host.data().storage['ledger.recent']).includes(historical.title))
  }))

test('history errors leave the inbox usable; a manual refresh retries and respects workspace branch', () =>
  run({ results: { 'agent.listSessions': fail, 'agents.list': { agents: [{ ...agent, title: '  ' }] },
    'workspace.list': { workspaces: [{ ...ws, branch: 'main' }], truncated: false } } }, async w => {
    const before = await w.request('console.sync')
    assert(!before.truncated && before.buckets[0].items[0].title === ws.name)
    w.host.respond('agent.listSessions', history)
    assert.deepEqual(await w.request('console.refresh'), { ok: true })
    const row = (await w.request('console.sync')).buckets[0].items[0]
    assert.deepEqual([row.title, row.agent, row.branch], [historical.title, agent.agent, 'main'])
    assert.equal(w.host.callsOf('agent.listSessions').length, 2)
  }))

test('status title discovery is throttled and later placeholder events keep the enriched title', () =>
  run({}, async w => {
    w.host.respond('agent.listSessions', history)
    await emit(w)
    await w.emit('agent.status.changed', { ...ev, title: ws.name, state: 'done' })
    for (const sessionId of ['b', 'c', 'd']) await w.emit('agent.status.changed', { ...ev, sessionId, state: 'working' })
    assert.equal(w.host.callsOf('agent.listSessions').length, 2)
    assert.equal((await w.request('console.sync')).buckets[0].items[0].title, historical.title)
  }))

const aliasId = 'identity:wt2:local:sample'
const pending = { ...old, workspaceListId: aliasId, sessionId: 'old', state: 'finished_unseen', finishedAt: 1 }
const input = { key: 's:old' }

test('migration preserves both attention states, clears old flags; history rekeys and adds stats', () =>
  run({ storage: { ledger: { view: { filterState: 'muted' }, entries: [
    { ...pending, flags: { muted: true } }, { ...pending, key: 's:wait', sessionId: 'wait', state: 'needs_you', flags: { pinned: true } }
  ] } }, results: { 'agent.listSessions': { sessions: [{ ...historical, sessionId: 'old' }], truncated: false } } }, async w => {
    const s = await w.request('console.sync')
    assert.equal(s.counts.unread, 1)
    assert.equal(s.counts.needsYou, 1)
    const row = s.buckets[1].items[0]
    assert.equal(row.target, 'workspace')
    assert.equal(row.workspaceName, ws.name)
    assert.deepEqual(row.history, { messageCount: 1, totalTokens: 10, createdAt: null, updatedAt: 1 })
    await w.request('console.markRead', input)
    const raw = JSON.stringify(w.host.data().storage.ledger)
    assert(!raw.includes('flags') && !raw.includes('view') && !raw.includes(aliasId))
  }))

test('readContext and terminal.list rekey old w: and raw-only status, including alias fallback on open', () =>
  run({ storage: { ledger: { entries: [{ ...pending, key: 'w:' + aliasId, sessionId: null }] } },
    results: { 'workspace.readContext': { ...context, workspaceId: aliasId },
      'terminal.list': { terminals: [{ id: 't' }], truncated: false },
      'workspace.open': (p: { workspaceId: string }) => p.workspaceId === aliasId ? { opened: true } : fail() }
  }, async w => {
    const row = (await w.request('console.sync')).buckets[0].items[0]
    assert.equal(row.key, 'w:canonical')
    assert(row.isFocusedWorkspace)
    await w.emit('agent.status.changed', { workspaceId: aliasId, sessionId: 'one', paneKey: 'p', state: 'done', receivedAt: 5 })
    const s = await w.request('console.sync')
    assert.equal(s.counts.total, 1)
    assert.equal(s.buckets[0].items[0].target, 'workspace')
    assert.deepEqual(await w.request('console.jump', { key: 's:one' }), { ok: true, method: 'workspace', markedRead: false })
    assert.deepEqual(w.host.callsOf('workspace.open'), [{ workspaceId: ws.id }, { workspaceId: aliasId }])
  }))

test('applyList rekeys exact identity spelling, path basename replaces an opaque name', () =>
  run({ storage: { ledger: { entries: [pending] } }, results: { 'workspace.list': { workspaces: [
    { ...ws, id: 'wt2:local:sample', name: aliasId }
  ], truncated: false } } }, async w => {
    const row = (await w.request('console.sync')).buckets[0].items[0]
    assert.equal(row.title, 'studio')
    assert.equal(row.target, 'workspace')
    await w.request('console.markRead', input)
    assert.equal(saved(w).entries[0].workspaceListId, 'wt2:local:sample')
  }))

test('raw-only event keeps a known session workspace; dual-id event repairs related entries', () =>
  run({ storage: { ledger: { entries: [pending] } }, results: { 'agents.list': { agents: [agent] } } }, async w => {
    await w.emit('agent.status.changed', { ...ev, workspaceListId: undefined, workspaceId: 'unseen', state: 'done' })
    await w.emit('agent.status.changed', { ...ev, workspaceId: aliasId, state: 'done' })
    const s = await w.request('console.sync')
    assert(s.buckets[0].items.every(r => r.workspaceName === ws.name))
    assert.equal(s.counts.total, 2)
  }))

test('terminal reused by another session: former owner opens workspace only and remains unread', () =>
  run({ storage: { ledger: { entries: [{ ...pending, workspaceListId: ws.id, terminalId: 't' }] } },
    results: { 'agents.list': { agents: [agent, { ...agent, sessionId: 'old', terminalId: null }] } }
  }, async w => {
    const rows = (await w.request('console.sync')).buckets[0].items
    assert.equal(rows.find(r => r.key === 's:old')?.target, 'workspace')
    assert.equal(rows.find(r => r.key === 's:one')?.target, 'terminal')
    assert.deepEqual(await w.request('console.jump', input), { ok: true, method: 'workspace', markedRead: false })
    assert.equal(w.host.callsOf('terminal.focus').length, 0)
    assert.equal((await w.request('console.sync')).counts.unread, 2)
  }))

test('unresolved cannot be marked or removed until complete refresh, next skips it', () =>
  run({ storage: { ledger: { entries: [{ ...pending, state: 'needs_you' }] } } }, async w => {
    assert.deepEqual(await w.request('console.jump', input), { ok: false, reason: 'workspace_missing' })
    assert.deepEqual(await w.request('console.markRead', input), { ok: false })
    assert.deepEqual(await w.request('console.remove', input), { ok: false })
    await emit(w)
    await w.command('fleet-console.jumpNext')
    assert.deepEqual(w.host.callsOf('terminal.focus'), [{ terminalId: 't' }])
    w.host.respond('workspace.list', { ...results['workspace.list'], truncated: true })
    await w.request('console.refresh')
    assert.deepEqual(await w.request('console.remove', input), { ok: false })
    w.host.respond('workspace.list', results['workspace.list'])
    await w.request('console.refresh')
    assert((await w.request('console.sync')).buckets[0].items[0].canRemove)
    assert.deepEqual(await w.request('console.remove', input), { ok: true })
    assert.equal((await w.request('console.sync')).counts.needsYou, 0)
  }))

test('a cached terminal can recover a workspace, but only its current session may focus', () =>
  run({ storage: { ledger: { entries: [{ ...pending, terminalId: 't' }] } },
    results: { 'terminal.list': { terminals: [{ id: 't' }], truncated: false }, 'agents.list': { agents: [agent] } }
  }, async w => {
    assert.deepEqual(await w.request('console.jump', input), { ok: true, method: 'workspace', markedRead: false })
    assert.equal(w.host.callsOf('terminal.focus').length, 0)
    assert.deepEqual(w.host.callsOf('workspace.open'), [{ workspaceId: ws.id }])
  }))

test('catalog switching to the known raw spelling rekeys previous rows and a dual-id event', () =>
  run({}, async w => {
    await emit(w)
    w.host.respond('workspace.list', { workspaces: [{ ...ws, id: 'raw' }], truncated: false })
    await w.request('console.refresh')
    await w.emit('agent.status.changed', { ...ev, sessionId: 'two', terminalId: undefined, state: 'waiting' })
    const s = await w.request('console.sync')
    assert.equal(s.counts.total, 2)
    assert(s.buckets.every(b => b.items[0].target === 'workspace'))
    await w.request('console.jump', { key: 's:one' })
    assert.deepEqual(w.host.callsOf('workspace.open'), [{ workspaceId: 'raw' }])
  }))

test('event during hydration wins against stale list reusing its terminal', () =>
  run({}, async w => {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    w.host.respond('agents.list', async () => { await gate; return { agents: [agent] } })
    const refresh = w.request('console.refresh')
    await wait(0)
    const event = w.emit('agent.status.changed', { ...ev, sessionId: 'two', state: 'waiting' })
    await wait(0)
    release()
    await Promise.all([event, refresh])
    const s = await w.request('console.sync')
    assert.equal(s.counts.total, 1)
    assert.equal(s.buckets[0].items[0].target, 'terminal')
    assert.equal(s.buckets[0].items[0].key, 's:two')
  }))

test('mismatched host cannot supply a private history title or rekey a workspace', () =>
  run({ storage: { ledger: { entries: [pending] } }, results: { 'agent.listSessions': { sessions: [
    { ...historical, sessionId: 'old', hostId: 'ssh:remote' }
  ], truncated: false } } }, async w => {
    const row = (await w.request('console.sync')).buckets[0].items[0]
    assert.equal(row.target, 'unresolved')
    assert(!row.history && row.title !== historical.title)
  }))

test('unresolved restored after refresh cannot be removed', () =>
  run({ storage: { ledger: { entries: [pending] } } }, async w => {
    await w.request('console.refresh')
    assert((await w.request('console.sync')).buckets[0].items[0].canRemove)
    w.host.respond('workspace.list', { workspaces: [{ ...ws, id: aliasId }], truncated: false })
    await w.request('console.refresh')
    assert.deepEqual(await w.request('console.remove', input), { ok: false })
    assert.equal((await w.request('console.sync')).buckets[0].items[0].target, 'workspace')
  }))

test('unknown workspace from live event auto-syncs catalog and resolves Pi history title by jsonl suffix', () =>
  run({}, async w => {
    const newWs = { id: 'identity:wt2:local:new-repo', kind: 'worktree', name: 'main', project: 'demo-repo', projectId: 'repo-demo',
      path: '/code/demo-repo', branch: 'main', hostId: 'local', status: { state: 'done', terminalCount: 0, unread: false, lastActivityAt: 20 } }
    const piPath = '/Users/dev/.pi/agent/sessions/--code-demo-repo--/2026-01-01T00-00-00-000Z_11111111-2222-4333-8444-555555555555.jsonl'
    w.host.respond('workspace.list', { workspaces: [ws, newWs], truncated: false })
    w.host.respond('agent.listSessions', { sessions: [
      { ...historical, sessionId: '11111111-2222-4333-8444-555555555555', agent: 'pi', title: 'Sync repository', workspaceId: newWs.id }
    ], truncated: false })
    await w.emit('agent.status.changed', {
      workspaceId: 'repo-demo::/code/demo-repo', workspaceListId: newWs.id, paneKey: 'structured-agent-session-1',
      sessionId: piPath, state: 'done', receivedAt: 20, mainAgent: { state: 'done', outcome: 'success', stateStartedAt: 20 }
    })
    await wait(20)
    const row = (await w.request('console.sync')).buckets[0].items[0]
    assert.equal(row.target, 'workspace')
    assert.equal(row.projectName, 'demo-repo')
    assert.equal(row.title, 'Sync repository')
    assert.deepEqual(await w.request('console.jump', { key: 's:' + piPath }), { ok: true, method: 'workspace', markedRead: false })
  }))

test('clicking an unresolved entry refreshes catalog on demand before failing', () =>
  run({ storage: { ledger: { entries: [pending] } } }, async w => {
    w.host.respond('workspace.list', { workspaces: [ws, { ...ws, id: aliasId, name: 'Recovered' }], truncated: false })
    assert.deepEqual(await w.request('console.jump', input), { ok: true, method: 'workspace', markedRead: false })
    assert.equal((await w.request('console.sync')).buckets[0].items[0].target, 'workspace')
  }))
