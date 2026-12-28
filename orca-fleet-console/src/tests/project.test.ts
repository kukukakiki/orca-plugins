import { assert, test } from 'orca/testing'
import { emptyDirectory, type LedgerEntry } from '../core/model'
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
const opts = { locale: 'en' }

test('single inbox, longest waiting, failures first, newest running and read', () => {
  const p = project(entries, dir, opts)
  assert.deepEqual(p.buckets.map(b => b.items.map(r => r.key)), [
    ['s:old', 's:new'], ['s:failed', 's:unknown', 's:ok'], ['s:run2', 's:run'], ['s:later', 's:read']
  ])
  assert.deepEqual(p.counts, { total: 9, needsYou: 2, unread: 3, unreadFailure: 1, running: 2, recent: 2 })
  assert.deepEqual(p, JSON.parse(JSON.stringify(p)))
})

test('title priority: task, history even when equal to workspace, live, workspace', () => {
  const meta = { ...dir.sessions['s:ok'], title: 'Live', historyTitle: 'Studio' }
  const row = (session: typeof meta) => project([entries[2]], { ...dir, sessions: { 's:ok': session } },
    { ...opts, focusedWorkspaceId: 'ws' }).buckets[0].items[0]
  assert.equal(row(meta).title, 'Review')
  const history = row({ ...meta, taskTitle: '' })
  assert.equal(history.title, ws.name)
  assert.equal(history.projectName, null)
  assert(history.isRemote && history.isFocusedWorkspace)
  assert.equal(row({ ...meta, taskTitle: '', historyTitle: '' }).title, 'Live')
})

test('missing workspace uses safe display name, never an opaque id', () => {
  for (const id of ['identity:wt2:local:1234', 'folder:123', '34356337-da95-4cf9-9cbc-db910655375e']) {
    const item = { ...entries[2], workspaceListId: id }
    const fallback = project([item], emptyDirectory(), { locale: 'zh' }).buckets[0].items[0]
    assert.equal(fallback.workspaceName, '未命名工作区')
    assert.equal(fallback.target, 'unresolved')
    assert(!fallback.canRemove)
    const p = project([item], { ...emptyDirectory(), displayNames: { [id]: 'Context' } }, opts)
    assert.equal(p.buckets[0].items[0].title, 'Context')
  }
})

test('hidden projects rank lower; fallback suppressed before counting; caps retain totals', () => {
  const hidden = { ...entry('hidden', 'needs_you', 0), workspaceListId: 'private' }
  const p = project([...entries, hidden, { ...entry('x', 'running', 8), key: 'w:ws' }],
    { ...dir, workspaces: { ws, private: { ...ws, hiddenProject: true } } }, opts)
  assert(p.buckets[0].items[2].isHiddenProject)
  assert.equal(p.counts.total, entries.length + 1)
  const capped = project(entries, dir, { ...opts, maxPerBucket: 1, maxRecent: 0 })
  assert(capped.rowsTruncated)
  assert.deepEqual(capped.buckets.map(b => [b.items.length, b.totalCount]), [[1, 2], [1, 3], [1, 2]])
})

test('view hash ignores event clock, tracks content, focus, target and locale', () => {
  const { viewHash } = project(entries, dir, opts)
  assert.equal(viewHash, project([...entries].reverse().map(e => ({ ...e, lastActivityAt: 50 })), dir, opts).viewHash)
  assert.notEqual(viewHash, project(entries, { ...dir, sessions: {} }, opts).viewHash)
  assert.notEqual(viewHash, project(entries, dir, { ...opts, focusedWorkspaceId: 'ws' }).viewHash)
  assert.notEqual(viewHash, project(entries, dir, { locale: 'zh' }).viewHash)
  assert.notEqual(viewHash, project(entries.map(e => ({ ...e, terminalId: 't' })),
    { ...dir, terminalOwners: new Map([['t', entries[0].key]]) }, opts).viewHash)
})
