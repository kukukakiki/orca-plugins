import { assert, test } from 'orca/testing'
import type { ConsoleSnapshot } from '../core/model'
import { patchList } from '../panel/patch'
import { CSS } from '../panel/styles'
import { agentAvatar } from '../panel/icons'
import { strings } from '../core/i18n'
import { project } from '../core/project'
import { formatAgo, formatDuration } from '../core/timing'
import { esc, notices, renderList, shell } from '../panel/render'

const key = `s:"><img src=x onerror='oops'>`
const snapshot: ConsoleSnapshot = {
  epoch: 'e', revision: 1, generatedAt: 1, partial: false, hydratedWorkspaces: 1, totalWorkspaces: 1,
  truncated: false, storageDegraded: false, canUndoMarkAll: false,
  ...project([{ kind: 'agent', key, workspaceListId: 'ws', state: 'finished_unseen', outcome: 'failure', firstSeenAt: 20 }],
    { workspaces: { ws: { workspaceListId: 'ws', name: '文档', projectName: 'Portal', projectId: null,
      hiddenProject: false, branch: 'Feature', hostId: null } }, sessions: { [key]: { key, title: '<script>alert(1)</script>', agent: 'Pi' } } }, { locale: 'zh' })
}

test('shell owns search, summary and undo; feedback is a non-shifting toast outside header', () => {
  assert.match(shell, /type="search"/)
  assert.match(shell, /id="fleet-list"/)
  assert.match(shell, /data-action="undoMarkAll"/)
  assert.match(shell, /data-section="running"/)
  assert(!shell.split('</header>')[0].includes('id="feedback"'))
  assert.match(shell, /<\/main><div id="feedback" role="status" class="toast"><\/div>/)
  const html = renderList(snapshot, '', 'zh', 1020)
  assert(!html.includes('<input'))
  assert.match(html, /data-since="20" data-mode="ago"[^>]*>刚刚/)
  assert.match(html, /全部已查/)
  assert.match(html, /aria-label="标为已查"/)
  assert.match(html, /失败/)
})

test('untrusted keys, titles and project labels cannot create elements or attributes', () => {
  assert.equal(esc(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;')
  const html = renderList({ ...snapshot, buckets: [{ ...snapshot.buckets[0], title: key }] }, '', 'en')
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
  assert.match(renderList({ ...snapshot, buckets: [] }, '', 'en'), /No sessions yet/)
  assert.match(renderList({ ...snapshot, buckets: [], partial: true }, '', 'zh'), /data-curve="rose".*正在同步工作区/)
  const running = { ...snapshot.buckets[0].items[0], state: 'running' as const, reasonText: '运行中' }
  const runHtml = renderList({ ...snapshot, buckets: [{ id: 'running', title: '正在运行', totalCount: 1, items: [running] }] }, '', 'zh')
  assert.match(runHtml, /data-curve="lemniscate"/)
  assert(!renderList(snapshot, '', 'zh').includes('curve-loader'))
  assert.match(CSS, /@keyframes curve-orbit/)
})

test('sync, truncated and degraded notices coexist, with an independent undo strip', () => {
  const t = strings('zh-CN')
  const message = notices({ ...snapshot, partial: true, truncated: true, rowsTruncated: true, storageDegraded: true }, t)
  for (const piece of [t.syncPartial, t.syncTruncated, t.rowsTruncated, t.syncDegraded]) assert(message.includes(piece))
  assert.equal(notices(snapshot, t), '')
  assert.match(shell, /id="undo" hidden/)
  assert.equal(t.undoAction, '撤销')
})

test('duration avoids 60-second rollover, scales to hours/days, and ago stays calm without seconds', () => {
  assert.equal(formatDuration(119999), '1m 59s')
  assert.equal(formatDuration(-1, 'zh'), '0 秒')
  assert.equal(formatDuration(2 * 3_600_000 + 15 * 60_000, 'zh'), '2 小时 15 分')
  assert.equal(formatDuration(2 * 86_400_000 + 3 * 3_600_000, 'en'), '2d 3h')
  assert.equal(formatAgo(45_000, 'zh'), '刚刚')
  assert.equal(formatAgo(11 * 60_000, 'zh'), '11 分钟前')
  assert.equal(formatAgo(9 * 3_600_000, 'zh'), '9 小时前')
  assert.equal(formatAgo(2 * 86_400_000, 'en'), '2d ago')
})

test('360px grid keeps one trailing action, inline brand and lightweight statistics', () => {
  const r = snapshot.buckets[0].items[0]
  const row = { ...r, terminalCount: 4, history: { messageCount: 13, totalTokens: 12345, createdAt: 1, updatedAt: 2 } }
  const html = renderList({ ...snapshot, buckets: [{ ...snapshot.buckets[0], items: [row] }] }, '', 'zh')
  assert.match(html, /data-brand="pi" width="20"/)
  assert.match(agentAvatar('Other Agent'), /data-brand="monogram".*>OA</)
  assert.match(html, /13 条消息 · 4 个终端/)
  assert.match(html, /title="[^"]*12345 Token/)
  assert(!html.replace(/<[^>]+>/g, '').includes('12345'))
  assert.equal(html.split('<li ')[1].match(/<button /g)?.length, 2)
  assert.match(CSS, /24px minmax\(0,1fr\) auto/)
  assert.match(CSS, /335px <= width <= 480px/)
  const html0 = renderList({ ...snapshot, buckets: [{ ...snapshot.buckets[0], items: [{ ...r, terminalCount: 0 }] }] }, '', 'zh')
  assert(!html0.includes('0 个终端'))
})

test('patchChildren preserves nested jump SVG and distinct sibling spans inside details', () => {
  const el = (tagName: string, className = '', dataset: Record<string, string> = {}, textContent = '', children: any[] = []) => {
    const node: any = {
      tagName, className, dataset, textContent, children,
      get firstElementChild() { return children[0] ?? null },
      get nextElementSibling() { return null },
      classList: { contains: (c: string) => className.split(' ').includes(c) },
      attributes: [],
      getAttributeNames: () => [],
      getAttribute: () => null,
      setAttribute: () => {},
      innerHTML: textContent,
      remove() { assert.fail(`should not remove ${tagName}.${className}`) },
      insertBefore(n: any) { children.push(n) }
    }
    return node
  }
  const svg = el('svg', 'agent-avatar', { brand: 'pi' }, '<path/>', [el('path')])
  const reason = el('SPAN', 'reason', {}, '已完成')
  const meta = el('SPAN', '', {}, '10 条消息')
  const details = el('SPAN', 'details', {}, '', [reason, meta])
  const jump = el('BUTTON', 'jump', { action: 'jump' }, '', [svg, el('STRONG', '', {}, 'Task'), el('TIME', '', {}, '1m'), details])
  const li = el('LI', '', { key: 's:1' }, '', [jump])

  const freshSvg = el('svg', 'agent-avatar', { brand: 'pi' }, '<path/>', [el('path')])
  const freshDetails = el('SPAN', 'details', {}, '', [el('SPAN', 'reason', {}, '已完成'), el('SPAN', '', {}, '11 条消息')])
  const freshJump = el('BUTTON', 'jump', { action: 'jump' }, '', [freshSvg, el('STRONG', '', {}, 'Task'), el('TIME', '', {}, '2m'), freshDetails])
  const freshLi = el('LI', '', { key: 's:1' }, '', [freshJump])

  const list = {
    ...el('MAIN', '', {}, '', [li]),
    ownerDocument: { activeElement: null, body: {}, hasFocus: () => false, createElement: () => ({ content: { children: [freshLi] } }) },
    contains: () => false
  }
  patchList(list as unknown as HTMLElement, '')
  assert.equal(jump.children[0], svg)
  assert.equal(meta.textContent, '11 条消息')
  assert.equal(reason.textContent, '已完成')
})

test('only a confirmed unresolved row exposes removal; read stays unavailable', () => {
  const row = { ...snapshot.buckets[0].items[0], target: 'unresolved' as const }
  for (const canRemove of [true, false]) {
    const html = renderList({ ...snapshot, buckets: [{ ...snapshot.buckets[0], items: [{ ...row, canRemove }] }] }, '', 'zh')
    assert.equal(html.includes('data-action="remove"'), canRemove)
    assert(!html.includes('markRead') && !html.includes('markAllRead'))
  }
})

test('keyed refresh keeps button identity and never restores focus into an inactive document', () => {
  const element = (tagName: string, dataset: object, children: object[] = []) => ({
    tagName, dataset, children, firstElementChild: children[0], nextElementSibling: null,
    classList: { contains: () => false }, attributes: [], getAttributeNames: () => [] as string[],
    innerHTML: 'old', remove() { assert.fail() }
  })
  const tree = () => element('LI', { key: 's:a' }, [element('BUTTON', { action: 'jump' })])
  const row = tree(), fresh = tree()
  const button = row.children[0] as ReturnType<typeof element>
  const replacement = fresh.children[0] as ReturnType<typeof element>
  replacement.innerHTML = 'new'
  let focused = false, restores = 0
  const doc = { activeElement: button, body: {}, hasFocus: () => focused,
    createElement: () => ({ content: { children: [fresh] } }) }
  Object.assign(button, { focus: () => { restores++ } })
  const list = { ...element('MAIN', {}, [row]), ownerDocument: doc, contains: () => true }
  patchList(list as unknown as HTMLElement, '')
  assert.equal(button.innerHTML, 'new')
  assert.equal(row.children[0], button)
  assert.equal(restores, 0)
  focused = true
  patchList(list as unknown as HTMLElement, '')
  assert.equal(restores, 0)
})
