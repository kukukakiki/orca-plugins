import { assert, test } from 'orca/testing'
import { defaultViewSpec, emptyDirectory, type LedgerEntry } from '../core/model'
import { project } from '../core/project'

function entry(id: string, state: LedgerEntry['state'], time: number, outcome?: LedgerEntry['outcome']): LedgerEntry {
  return { key: `s:${id}`, kind: 'agent', workspaceListId: 'ws', state, firstSeenAt: 0, stateStartedAt: time,
    finishedAt: time, acknowledgedAt: time, outcome }
}
const entries = [entry('run', 'running', 7), entry('read', 'acknowledged', 1), entry('ok', 'finished_unseen', 5, 'success'),
  entry('old', 'needs_you', 1), entry('failed', 'finished_unseen', 2, 'failure'), entry('new', 'needs_you', 9),
  entry('run2', 'running', 8), entry('unknown', 'finished_unseen', 6, 'unconfirmed'), entry('later', 'acknowledged', 9)]
const ws = { workspaceListId: 'ws', name: 'Studio', projectName: 'Studio', projectId: 'p', branch: 'main', hostId: 'ssh:a', hiddenProject: false }
const dir = { workspaces: { ws }, sessions: { 's:ok': { key: 's:ok', title: 'Studio', taskTitle: 'Review', agent: 'Pi' } } }
const view = defaultViewSpec()
const opts = { locale: 'en' }

test('attention order, longest waiting, failures first, newest-first running and read', () => {
  const p = project(entries, view, dir, opts)
  assert.deepEqual(p.buckets.map(b => b.items.map(r => r.key)), [
    ['s:old', 's:new'], ['s:failed', 's:unknown', 's:ok'], ['s:run2', 's:run'], ['s:later', 's:read']
  ])
  assert.deepEqual(p.counts, { total: 9, needsYou: 2, unread: 3, unreadFailure: 1, running: 2, recent: 2 })
  assert.deepEqual(view.collapsed, ['acknowledged'])
})

test('project grouping uses original name after title deduplication; ungrouped and remote are explicit', () => {
  const p = project([...entries, { ...entry('x', 'running', 8), workspaceListId: 'x' }], { ...view, groupBy: 'project' }, dir,
    { ...opts, focusedWorkspaceId: 'ws' })
  assert.deepEqual(p.buckets.map(b => b.title), ['Studio', 'Ungrouped'])
  assert(!p.buckets[0].id.includes('Studio'))
  const items = p.buckets[0].items
  assert.deepEqual(items.map(r => r.key), ['s:old', 's:new', 's:failed', 's:unknown', 's:ok', 's:run2', 's:run', 's:later', 's:read'])
  assert.equal(items[4].title, 'Review')
  assert.equal(items[4].projectName, null)
  assert(items[4].isRemote && items[4].isFocusedWorkspace)
})

test('hidden projects rank lower, never disappear', () => {
  const hidden = { ...entry('hidden', 'needs_you', 0), workspaceListId: 'private' }
  const p = project([...entries, hidden], view, { ...dir, workspaces: { ws, private: { ...ws, hiddenProject: true } } }, opts)
  assert(p.buckets[0].items[2].isHiddenProject)
  assert.equal(p.counts.needsYou, 3)
})

test('projection suppresses ghost fallback before filtering and counting', () => {
  const p = project([...entries, { ...entry('ghost', 'needs_you', 1), key: 'w:ws' }], { ...view, filterState: 'running' }, emptyDirectory(), opts)
  assert.equal(p.buckets.length, 1)
  assert.equal(p.counts.total, entries.length)
  assert.equal(p.counts.needsYou, 2)
})

test('hash is stable across reordering but tracks labels, focus, locale and collapse', () => {
  const { viewHash } = project(entries, view, dir, opts)
  assert.equal(viewHash, project([...entries].reverse(), view, dir, opts).viewHash)
  assert.notEqual(viewHash, project(entries, view, { ...dir, sessions: {} }, opts).viewHash)
  assert.notEqual(viewHash, project(entries, view, dir, { ...opts, focusedWorkspaceId: 'ws' }).viewHash)
  assert.notEqual(viewHash, project(entries, view, dir, { locale: 'zh' }).viewHash)
  assert.notEqual(viewHash, project(entries, { ...view, collapsed: [] }, dir, opts).viewHash)
})

test('row caps keep global counts and per-bucket totals; recent can be disabled', () => {
  const p = project(entries, view, dir, { ...opts, maxPerBucket: 1, maxRecent: 0 })
  assert(p.rowsTruncated)
  assert.equal(p.counts.total, 9)
  assert.deepEqual(p.buckets.map(b => [b.count, b.totalCount]), [[1, 2], [1, 3], [1, 2]])
  const byProject = project(entries, { ...view, groupBy: 'project' }, dir, { ...opts, maxPerBucket: 2 })
  assert(byProject.rowsTruncated)
  assert.equal(byProject.buckets[0].totalCount, 9)
})

test('projected output is strict JSON with no undefined object property values', () => {
  function assertStrictJson(value: unknown, path = '$') {
    assert.notEqual(value, undefined, `undefined at ${path}`)
    if (typeof value === 'number') assert(Number.isFinite(value), `non-finite number at ${path}`)
    if (Array.isArray(value)) value.forEach((item, i) => assertStrictJson(item, `${path}[${i}]`))
    else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) assertStrictJson(v, `${path}.${k}`)
    }
  }
  assertStrictJson(project(entries, view, dir, opts))
  assertStrictJson(project(entries, { ...view, groupBy: 'project' }, dir, opts))
})
