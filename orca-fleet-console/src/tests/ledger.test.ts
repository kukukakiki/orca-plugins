import { assert, test } from 'orca/testing'
import { entryKeyFor, Ledger, type LiveOutcome, type LiveState } from '../core/ledger'

function emit(l: Ledger, state: LiveState, now: number, outcome?: LiveOutcome, sessionId = 'one') {
  return l.applyAgentStatus({ workspaceListId: 'w', paneKey: sessionId, sessionId, state, receivedAt: now, outcome }, now)!
}

test('done always raises unseen, even immediately after reading; missing outcome is unconfirmed', () => {
  const l = new Ledger()
  for (const outcome of ['success', 'failure', 'unconfirmed', undefined] as const) {
    const e = emit(l, 'done', 10, outcome)
    assert.equal(e.state, 'finished_unseen')
    assert.equal(e.outcome, outcome ?? 'unconfirmed')
    assert(l.markRead(e.key, 11))
  }
})

test('identity upgrades pane → terminal → session without losing the result or duplicating on a weaker event', () => {
  const l = new Ledger()
  const ev = { workspaceListId: 'w', paneKey: 'p', state: 'done' as const, receivedAt: 1 }
  assert.equal(entryKeyFor({}), null)
  assert.equal(l.applyAgentStatus(ev, 1)?.key, 'p:p')
  assert.equal(l.applyAgentStatus({ ...ev, terminalId: 't' }, 2)?.key, 't:t')
  l.applyAgentList('w', [{ sessionId: 's', terminalId: 't', state: 'done' }], 3)
  assert.equal(l.applyAgentStatus({ ...ev, terminalId: 't' }, 4)?.key, 's:s')
  assert.equal(l.applyAgentStatus(ev, 5)?.key, 's:s')
  assert.equal(l.size, 1)
  assert.equal(l.get('s:s')?.firstSeenAt, 1)
})

test('fallback promotes to a single session; unread=false cannot clear unseen', () => {
  const l = new Ledger()
  l.ensureFallback('w', { unread: true }, 5)
  l.applyAgentList('w', [{ sessionId: 'one', state: 'done' }], 10)
  assert(!l.get('w:w'))
  assert.equal(l.get('s:one')?.finishedAt, 5)
  l.ensureFallback('w', { unread: false }, 11)
  assert.equal(l.get('s:one')?.state, 'finished_unseen')
  l.ensureFallback('w', { unread: true }, 12)
  assert.equal(l.size, 1)
})

test('permission fallback gives way to live session states and never appears alongside multiple sessions', () => {
  const l = new Ledger()
  assert.equal(l.ensureFallback('w', { state: 'permission' }, 9)?.reason, 'permission')
  l.applyAgentList('w', [{ sessionId: 'one', state: 'working', stateStartedAt: 1 }, { sessionId: 'two', state: 'done' }], 10)
  assert.equal(l.size, 2)
  assert(!l.get('w:w'))
  assert.equal(l.get('s:one')?.state, 'running')
  assert.equal(l.get('s:two')?.outcome, 'unconfirmed')
  assert.equal(l.removeWorkspace('w'), 2)
})

test('a workspace permission fallback cannot overrule a freshly listed completed session', () => {
  const l = new Ledger()
  l.ensureFallback('w', { state: 'permission' }, 90)
  l.applyAgentList('w', [{ sessionId: 'one', state: 'done', stateStartedAt: 80 }], 100)
  assert.equal(l.get('s:one')?.state, 'finished_unseen')
  assert.equal(l.get('s:one')?.finishedAt, 80)
  assert.equal(l.size, 1)
})

test('reading fallback survives promotion, but new activity is visible', () => {
  const l = new Ledger()
  l.ensureFallback('w', { unread: true }, 9)
  l.markRead('w:w', 12)
  l.applyAgentList('w', [{ sessionId: 'one', state: 'done', stateStartedAt: 8 }], 20)
  assert.equal(l.get('s:one')?.state, 'acknowledged')
  l.applyAgentList('w', [{ sessionId: 'one', state: 'done', stateStartedAt: 21 }], 22)
  assert.equal(l.get('s:one')?.state, 'finished_unseen')
})

test('interrupted continuations restore priorUnseen; without a prior, acknowledge automatically', () => {
  for (const outcome of ['cancellation', 'superseded', 'interruption'] as const) {
    const l = new Ledger()
    assert.equal(emit(l, 'done', 1, outcome).readBy, 'auto')
    emit(l, 'done', 2, 'failure')
    assert.deepEqual(emit(l, 'working', 3).priorUnseen, { outcome: 'failure', finishedAt: 2 })
    emit(l, 'waiting', 4)
    const e = emit(l, 'done', 5, outcome)
    assert.equal(e.state, 'finished_unseen')
    assert.equal(e.outcome, 'failure')
    assert.equal(e.finishedAt, 2)
    assert(!e.priorUnseen)
  }
})

test('reconciliation demotes only missing running sessions and preserves richer outcomes', () => {
  const l = new Ledger()
  emit(l, 'working', 1)
  emit(l, 'blocked', 2, undefined, 'two')
  emit(l, 'done', 3, 'failure', 'three')
  l.applyAgentList('w', [{ sessionId: 'three', state: 'done', stateStartedAt: 3 }], 10, { demoteMissing: true })
  assert.equal(l.get('s:one')?.outcome, 'unconfirmed')
  assert.equal(l.get('s:two')?.state, 'needs_you')
  assert.equal(l.get('s:three')?.outcome, 'failure')
})

test('undo restores only untouched results; new working and newly read done cannot roll back', () => {
  const l = new Ledger()
  for (const id of ['one', 'two', 'three']) emit(l, 'done', 1, 'success', id)
  emit(l, 'blocked', 1, undefined, 'four')
  assert.equal(l.markAllRead(2).count, 3)
  emit(l, 'working', 3)
  emit(l, 'done', 4, 'failure', 'two')
  l.markRead('s:two', 5)
  assert.equal(l.undoMarkAll(6), 1)
  assert.deepEqual(l.all().map(e => e.state), ['running', 'acknowledged', 'finished_unseen', 'needs_you'])
  assert.equal(l.undoMarkAll(7), 0)
})

test('undo expires at 60s and subsequent empty batch does not replace it', () => {
  const l = new Ledger()
  emit(l, 'done', 1)
  l.markAllRead(2)
  l.markAllRead(3)
  assert(l.canUndoMarkAll(60001))
  assert(!l.canUndoMarkAll(60002))
  assert.equal(l.undoMarkAll(60002), 0)
})

test('dismiss targets only attention items and dismissAllNeeds leaves unread intact', () => {
  const l = new Ledger()
  emit(l, 'waiting', 1)
  emit(l, 'done', 1, undefined, 'two')
  emit(l, 'working', 1, undefined, 'three')
  assert(!l.markRead('s:one', 2))
  assert.equal(l.dismissAllNeeds(2), 1)
  assert(l.dismiss('s:two', 3))
  assert(!l.dismiss('s:three', 3))
  assert.equal(l.get('s:one')?.readBy, 'user')
})

test('seven days is inclusive; expiry never drops an unread or waiting session', () => {
  const l = new Ledger()
  emit(l, 'done', 1)
  l.markRead('s:one', 2)
  emit(l, 'done', 1, undefined, 'two')
  emit(l, 'waiting', 1, undefined, 'three')
  assert.equal(l.pruneExpired(604800002), 0)
  assert.equal(l.pruneExpired(604800003), 1)
  assert.equal(l.size, 2)
})
