import { assert, test } from 'orca/testing'
import { defaultViewSpec, type ConsoleSnapshot } from '../core/model'
import { strings } from '../core/i18n'
import { project } from '../core/project'
import { formatDuration } from '../core/timing'
import { esc, notices, renderList, shell } from '../panel/render'

const key = `s:"><img src=x onerror='oops'>`
const snapshot: ConsoleSnapshot = {
  epoch: 'e', revision: 1, generatedAt: 1, partial: false, hydratedWorkspaces: 1, totalWorkspaces: 1,
  truncated: false, storageDegraded: false, canUndoMarkAll: false,
  ...project([{ kind: 'agent', key, workspaceListId: 'ws', state: 'finished_unseen', outcome: 'failure', firstSeenAt: 20 }],
    defaultViewSpec(), { workspaces: { ws: { workspaceListId: 'ws', name: '文档', projectName: 'Portal', projectId: null,
      hiddenProject: false, branch: 'Feature', hostId: null } }, sessions: { [key]: { key, title: '<script>alert(1)</script>', agent: 'Pi' } } }, { locale: 'zh' })
}

test('shell owns search, filters and undo; row HTML only contains list controls and timers', () => {
  assert.match(shell, /type="search"/)
  assert.match(shell, /id="fleet-list"/)
  assert.match(shell, /data-action="undoMarkAll"/)
  assert.match(shell, /data-filter="running"/)
  const html = renderList(snapshot, '', 'zh', 1020)
  assert(!html.includes('<input'))
  assert.match(html, /data-since="20">1.0 秒/)
  assert.match(html, /全部已查/)
  assert.match(html, /aria-label="标为已查"/)
  assert.match(html, /失败/)
})

test('untrusted keys, titles and project labels cannot create elements or attributes', () => {
  assert.equal(esc(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;')
  const html = renderList({ ...snapshot, buckets: [{ ...snapshot.buckets[0], id: key, title: key }] }, '', 'en')
  assert(!html.includes('<script') && !html.includes('<img'))
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /&quot;&gt;&lt;img/)
})

test('local search is case-insensitive across metadata, hides global actions and does not mutate view', () => {
  for (const q of ['文档', 'pI', 'portal', 'FeAture', '失败', 'alert(1)']) {
    const html = renderList(snapshot, q, 'zh')
    assert.match(html, /data-action="jump"/)
    assert(!html.includes('markAllRead'))
  }
  assert.match(renderList(snapshot, '无结果', 'zh'), /没有匹配/)
  assert.match(renderList({ ...snapshot, buckets: [] }, '', 'en'), /Nothing here/)
  assert.deepEqual(snapshot.view, defaultViewSpec())
})

test('sync, truncated and degraded notices coexist, with an independent undo strip', () => {
  const t = strings('zh-CN')
  const message = notices({ ...snapshot, partial: true, truncated: true, rowsTruncated: true, storageDegraded: true }, t)
  for (const piece of [t.syncPartial, t.syncTruncated, t.rowsTruncated, t.syncDegraded]) assert(message.includes(piece))
  assert.equal(notices(snapshot, t), '')
  assert.match(shell, /id="undo" hidden/)
  assert.equal(t.undoAction, '撤销')
})

test('duration avoids 60-second rollover and clamps future timestamps', () => {
  assert.equal(formatDuration(119999), '1 m 59 s')
  assert.equal(formatDuration(-1, 'zh'), '0 毫秒')
})
