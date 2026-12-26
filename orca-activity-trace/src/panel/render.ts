import { fold, segments, summarize } from '../core/fold'
import { strings } from '../core/i18n'
import { live, waiting, type Activity, type ActivityDetail, type ActivityStatus, type ActivityStream, type LookKey, type TraceSnapshot } from '../core/model'
import { formatDuration } from '../core/timing'
import { diffBlocks } from '../core/diffstat'
import { agentAvatar, icons, lookIcon, modelLogo, statusGlyph } from './icons'

export function esc(value: unknown) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}
export class UiState {
  expanded = new Map<string, boolean>()
  collapsed = new Set<string>()
  details = new Map<string, ActivityDetail | null | undefined>()
  confirm = false
  message = ''
}
const FILE_LOOKS = new Set<LookKey>(['read', 'list', 'edit', 'write'])

function iconLabel(label: string) {
  return `title="${esc(label)}" aria-label="${esc(label)}"`
}

function diffNumbers(added: number, removed: number) {
  return `<span class="numbers">${added > 0 || removed === 0 ? `<b class="add">+${esc(added)}</b>` : ''}${removed > 0 || added === 0 ? `<b class="remove">−${esc(removed)}</b>` : ''}</span>`
}

function stat(added: number, removed: number, blocks = diffBlocks(added, removed)) {
  return `${diffNumbers(added, removed)}<span class="blocks" aria-hidden="true">${blocks.map(b => `<i class="${esc(b)}"></i>`).join('')}</span>`
}

function diffPills(added: number, removed: number) {
  return `${added > 0 ? `<span class="pill add">+${esc(added)}</span>` : ''}${removed > 0 ? `<span class="pill remove">−${esc(removed)}</span>` : ''}`
}

function splitPath(value: string) {
  const trimmed = value.replace(/[\\/]+$/, '')
  if (!trimmed) return { base: value }
  const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  if (slash < 0) return { base: value }
  return { dir: value.slice(0, slash + 1), base: value.slice(slash + 1) }
}

function agentLabel(agent: string, fallback: string) {
  const raw = agent.trim()
  if (!raw) return fallback
  switch (raw.toLowerCase().replace(/[ _-]/g, '')) {
    case 'pi': return 'Pi'
    case 'picodingagent': return 'Pi'
    case 'codex': return 'Codex'
    case 'codexcli': return 'Codex'
    case 'claude': return 'Claude'
    case 'claudecode': return 'Claude Code'
    case 'antigravity': return 'Antigravity'
    case 'gemini': return 'Gemini'
    case 'geminicli': return 'Gemini'
    case 'orca': return 'Orca'
    default: return raw
  }
}

function formatSummary(r: Activity) {
  if (FILE_LOOKS.has(r.look) && /[\\/]/.test(r.summary)) {
    const { dir, base } = splitPath(r.summary)
    return `<span class="file-path" title="${esc(r.summary)}">${dir ? `<span class="dir">${esc(dir)}</span>` : ''}<span class="base">${esc(base)}</span></span>`
  }
  return `<code class="clip row-summary">${esc(r.summary)}</code>`
}

const LOOK_ORDER: readonly LookKey[] = ['think', 'shell', 'read', 'list', 'edit', 'write', 'search', 'web', 'browser', 'agent', 'plan', 'ask', 'mcp', 'orca', 'skill', 'other']

function countBreakdown(rows: Activity[]) {
  const counts = new Map<LookKey, number>()
  for (const r of rows) counts.set(r.look, (counts.get(r.look) ?? 0) + 1)
  return LOOK_ORDER.filter(k => counts.has(k)).map(k => [k, counts.get(k)!] as const)
}

export function render(s: TraceSnapshot, ui: UiState, locale: string, now = Date.now()) {
  const t = strings(locale), { settings: opts, health } = s
  function summary(rows: Activity[], ended: boolean, open: boolean, key: string) {
    const a = summarize(rows, now)
    const parts = countBreakdown(rows)
    const uncertain = rows.filter(r => r.status === 'unknown').length
    const canceled = rows.filter(r => r.status === 'canceled').length
    const anyFailed = a.failures.length > 0
    const tone: ActivityStatus = !ended ? 'running' : anyFailed ? 'failed' : uncertain ? 'unknown' : canceled === rows.length ? 'canceled' : 'completed'
    const drawer = open && (a.files.length || a.commands.length || a.uncounted)
      ? `<div class="fold-drawer ${anyFailed ? 'has-fail' : ''}">
          ${a.uncounted ? `<div class="drawer-note">${esc(a.uncounted)} ${esc(t.uncounted)}</div>` : ''}
          ${a.files.map(f => {
            const p = splitPath(f.file)
            return `<div class="file" title="${esc(f.file)}"><span class="drawer-ico ok">${lookIcon('edit', 13)}</span><span class="file-path">${p.dir ? `<span class="dir">${esc(p.dir)}</span>` : ''}<span class="base">${esc(p.base)}</span></span>${stat(f.added, f.removed)}</div>`
          }).join('')}
          ${a.commands.map(r => `<div class="file failed" title="${esc(r.summary)}"><span class="drawer-ico bad">${lookIcon('shell', 13)}</span><code class="clip">$ ${esc(r.summary)}</code>${r.exitCode != null ? `<span class="pill bad">${t.exit} ${esc(r.exitCode)}</span>` : `<span class="pill bad">${esc(t.status.failed)}</span>`}</div>`).join('')}
        </div>` : ''
    const breakdownTitle = parts.map(([k, n]) => `${t.look[k]} ${n}`).join(' · ')
    return `<button class="summary tone-${tone}${open ? ' is-open' : ''}" data-action="fold" data-key="${esc(key)}" aria-expanded="${open}" title="${esc(breakdownTitle)}">
      <span class="fold-tile tone-${tone}">${icons.layers}</span>
      <strong class="fold-title">${esc(ended ? t.steps(rows.length) : t.earlier(rows.length))}</strong>
      ${parts.length ? `<span class="look-bar" aria-hidden="true">${parts.map(([k, n]) => `<i data-look="${k}" style="flex-grow:${n}"></i>`).join('')}</span>` : ''}
      <span class="fold-right">
        ${a.files.length ? `<span class="file-stat"><span class="file-count muted">${esc(t.files(a.files.length))}</span>${diffNumbers(a.added, a.removed)}</span>` : ''}
        ${a.uncounted ? `<span class="uncounted muted nowrap">${esc(a.uncounted)} ${t.uncounted}</span>` : ''}
        ${anyFailed ? `<span class="pill bad">${esc(t.status.failed)} ${esc(a.failures.length)}</span>` : ''}
        ${uncertain ? `<span class="pill warn">${uncertain} ${t.status.unknown}</span>` : ''}${canceled && !anyFailed && !uncertain ? `<span class="pill muted">${canceled} ${t.status.canceled}</span>` : ''}
        ${a.duration > 0 || !ended ? `<time>${esc(formatDuration(a.duration, locale))}</time>` : ''}
        ${statusGlyph(tone, opts.loader)}
        ${open ? icons.chevDown : icons.chevRight}
      </span>
    </button>${drawer}`
  }
  function detail(r: Activity) {
    const data = ui.details.get(r.id)
    const changes = summarize([r], now)
    const text = (['command', 'path', 'diff', 'note', 'error'] as const).map(k => data?.[k]
      ? `<div class="frame"><small>${t[k]}</small><pre class="${k}">${esc(data[k])}</pre></div>` : '').join('')
    return `<div class="detail">
      <div class="detail-meta"><small>${esc(r.tool)} · ${esc(t.status[r.status])}${r.exitCode == null ? '' : ` · ${t.exit} ${esc(r.exitCode)}`}</small>
      ${changes.files.length ? stat(changes.added, changes.removed) : ''}
      ${changes.uncounted ? `<small>${esc(changes.uncounted)} ${t.uncounted}</small>` : ''}</div>
      ${text || `<p class="detail-empty">${data === undefined ? t.loading : t.unavailable}</p>`}</div>`
  }
  function row(r: Activity) {
    const open = ui.details.has(r.id), running = live(r)
    const changes = r.changes?.length ? summarize([r], now) : null
    const time = running ? `<time data-since="${esc(r.start)}">${esc(formatDuration(now - r.start, locale))}</time>` :
      r.end != null ? `<time>${esc(formatDuration(r.end - r.start, locale))}</time>` : ''
    const wash = r.status === 'running' || r.status === 'asking' || r.status === 'failed'
    return `<div class="step ${esc(r.status)}${wash ? ' has-wash' : ''}${open ? ' is-open' : ''}" data-look="${esc(r.look)}">
      <button class="row" data-action="detail" data-key="${esc(r.id)}" aria-expanded="${open}" title="${esc(t.look[r.look])} · ${esc(r.summary)}">
        <span class="cat-icon" data-look="${esc(r.look)}" aria-hidden="true">${lookIcon(r.look, 14)}</span>
        <span class="cat-title">${esc(t.look[r.look])}</span>
        ${formatSummary(r)}
        <span class="row-right">
          ${changes && (changes.added > 0 || changes.removed > 0) ? diffPills(changes.added, changes.removed) : ''}
          ${r.status === 'failed' && r.exitCode != null ? `<span class="pill bad">${t.exit} ${esc(r.exitCode)}</span>` : ''}
          ${time}
          <span class="state" aria-label="${esc(t.status[r.status])}" title="${esc(t.status[r.status])}">${statusGlyph(r.status, opts.loader)}</span>
          ${open ? icons.chevDown : icons.chevRight}
        </span>
      </button>${open ? detail(r) : ''}</div>`
  }
  function stream(a: ActivityStream) {
    const collapsed = ui.collapsed.has(a.key)
    const segs = collapsed ? [] : segments(a)
    const content = collapsed ? '' : segs.map(g => {
      const plan = fold(g, opts, ui.expanded.get(g.id))
      return `<section>${plan.group.length ? summary(plan.group, plan.ended, plan.open, g.id) : ''}${plan.visible.map(row).join('')}</section>`
    }).join('')
    const failCount = a.rows.filter(r => r.status === 'failed').length
    const label = agentLabel(a.agent, t.agentFallback)
    const wsLabel = a.workspaceName || a.workspaceId || t.unknown
    const toggleLabel = collapsed ? t.expandCard : t.collapseCard
    const body = a.remoteStatusOnly
      ? `<div class="remote">◇ ${t.remote}</div>`
      : a.rows.length ? content : `<div class="remote">${esc(t.waitingTool)}</div>`
    return `<article class="${collapsed ? 'collapsed' : ''}"><header>
      <button class="card-toggle" data-action="card" data-key="${esc(a.key)}" aria-expanded="${!collapsed}" title="${esc(toggleLabel)}">
        ${collapsed ? icons.chevRight : icons.chevDown}
        ${agentAvatar(a.agent, 24, a.model)}
        <span class="identity">
          <span class="id-top"><strong class="agent-name clip">${esc(label)}</strong>${a.model ? `<span class="model-tag" title="${esc(a.model)}">${modelLogo(a.model, 13)}<code class="model-name clip">${esc(a.model)}</code></span>` : ''}</span>
          <span class="id-sub clip muted">${esc(wsLabel)}${collapsed && a.rows.length ? ` · ${esc(t.steps(a.rows.length))}` : ''}</span>
        </span>
      </button>
      <span class="card-status">
        ${collapsed && failCount ? `<span class="pill bad">${esc(t.status.failed)} ${esc(failCount)}</span>` : ''}
        <span class="chip ${esc(a.state)}" title="${esc(t.status[a.state])}"><i></i><span class="chip-full">${esc(t.status[a.state])}</span><span class="chip-short" aria-hidden="true">${esc(t.shortStatus[a.state])}</span></span>
      </span>
      ${a.terminalId && !s.demo ? `<button class="icon-btn jump" data-action="focus" data-key="${esc(a.key)}" ${iconLabel(t.focus)}>${icons.focus}</button>` : ''}</header>
      ${collapsed ? '' : body}</article>`
  }
  const allCollapsed = s.streams.length > 0 && s.streams.every(st => ui.collapsed.has(st.key))
  const working = s.streams.filter(st => st.state === 'working').length
  const pending = s.streams.filter(st => waiting(st.state)).length
  const pendingLabel = s.streams.some(st => st.state === 'waiting') ? 'waiting' : 'blocked'
  const summaryText = working || pending
    ? `${working ? `<span class="working">${esc(working)} ${esc(t.shortStatus.working)}</span>` : ''}
       ${pending ? `<span class="waiting">${esc(pending)} ${esc(t.shortStatus[pendingLabel])}</span>` : ''}`
    : s.streams.length ? esc(t.streams(s.streams.length)) : ''
  const notices = [ui.message, health.droppedEvents ? `${t.dropped}: ${health.droppedEvents}` : '', health.storageError ? t.storage : '', health.truncated ? t.truncated : ''].filter(Boolean)
  const empty = `<div class="empty">${agentAvatar('orca', 36)}<strong>${esc(t.emptyTitle)}</strong><p>${esc(t.empty)}</p></div>`
  return `<main class="${esc(opts.strength)} ${esc(opts.density)}">
    <div class="topbar">
      <nav>
        <span class="nav-summary">${summaryText}</span>
        ${s.streams.length ? `<button class="icon-btn" data-action="collapseAll" aria-pressed="${allCollapsed}" ${iconLabel(allCollapsed ? t.expandAll : t.collapseAll)}>${allCollapsed ? icons.chevronsUpDown : icons.chevronsDownUp}</button>` : ''}
        <button class="icon-btn" data-action="reset" ${iconLabel(t.reset)}${s.demo ? ' disabled' : ''}>${icons.trash}</button>
      </nav>
      ${ui.confirm ? `<aside class="confirm-bar"><span>${esc(t.confirm)}</span><span class="confirm-actions">
        <button class="icon-btn danger" data-action="clear" ${iconLabel(t.confirmClear)}>${icons.check}</button>
        <button class="icon-btn" data-action="cancel" ${iconLabel(t.cancel)}>${icons.x}</button>
      </span></aside>` : ''}
    </div>
    ${notices.length ? `<aside role="status">${esc(notices.join(' · '))}</aside>` : ''}
    ${s.streams.map(stream).join('') || empty}</main>`
}
