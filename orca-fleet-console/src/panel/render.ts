import type { ConsoleSnapshot, ProjectedRow } from '../core/model'
import { strings, type Strings } from '../core/i18n'
import { formatDuration } from '../core/timing'
import { icon } from './icons'

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export const filters = [
  ['all', 'filterAll', 'total'], ['needs_you', 'filterNeeds', 'needsYou'],
  ['finished_unseen', 'filterUnread', 'unread'], ['running', 'filterRunning', 'running']
] as const

export const shell = `<header>
  <div class="filters">${filters.map(([id]) => `<button data-filter="${id}"><span></span> <b>0</b></button>`).join('')}</div>
  <div class="tools"><label>${icon('search')}<input type="search" autocomplete="off" spellcheck="false"></label>
    <button data-view="session"></button><button data-view="project"></button>
    <button data-action="refresh">${icon('refresh')}</button>
  </div>
  <div role="status"><div id="notice"></div><div id="feedback"></div>
    <div id="undo" hidden><span></span> <button data-action="undoMarkAll"></button></div>
  </div>
</header><main id="fleet-list"></main>`

export function notices(s: ConsoleSnapshot, t: Strings) {
  return [s.partial && t.syncPartial, s.truncated && t.syncTruncated, s.rowsTruncated && t.rowsTruncated,
    s.storageDegraded && t.syncDegraded].filter(Boolean).join(' ')
}

function action(id: string, label: string, svg?: string) {
  return `<button data-action="${id}" title="${esc(label)}" aria-label="${esc(label)}">${svg ?? esc(label)}</button>`
}

function row(r: ProjectedRow, locale: string, t: Strings, now: number) {
  const tone = r.state === 'finished_unseen' ? r.outcome ?? 'unconfirmed' : r.state
  const tags = [r.isRemote && t.remoteTag, r.isHiddenProject && t.hiddenTag, r.isFocusedWorkspace && t.focusedTag]
    .filter(Boolean).map(tag => `<small>${tag}</small>`).join('')
  const label = [r.projectName, r.workspaceName, r.agent, r.reasonText, r.title, r.branch].filter(Boolean).join(' · ')
  const read = r.state === 'finished_unseen'
  return `<li data-key="${esc(r.key)}" class="${esc(tone)}">
    <button class="jump" data-action="jump" title="${esc(label)}" aria-label="${esc(t.open + ': ' + label)}">
      <span class="line"><i></i><strong>${r.projectName ? `<span class="project">${esc(r.projectName)} / </span>` : ''}${esc(r.workspaceName)}</strong>
        ${r.agent ? `<code>${esc(r.agent)}</code>` : ''}${tags}<time data-since="${esc(String(r.sinceAt))}">${formatDuration(now - r.sinceAt, locale)}</time></span>
      <span class="line detail"><span class="reason">${esc(r.reasonText)}</span>${r.title ? `<span class="title">${esc(r.title)}</span>` : ''}
        ${r.branch ? `<span class="branch">${esc(r.branch)}</span>` : ''}</span>
    </button>
    ${read ? action('markRead', t.markRead, icon('check')) : ''}
    ${read || r.state === 'needs_you' ? action('dismiss', t.dismiss, icon('close')) : ''}
    ${!r.canJumpWorkspace ? action('remove', t.remove) : ''}
  </li>`
}

export function renderList(s: ConsoleSnapshot, query: string, locale: string, now = Date.now()): string {
  const t = strings(locale)
  const needle = query.trim().toLowerCase()
  const html = s.buckets.map(b => {
    const items = needle ? b.items.filter(r => [b.title, r.workspaceName, r.projectName, r.branch, r.agent, r.title, r.reasonText]
      .some(v => v?.toLowerCase().includes(needle))) : b.items
    if (!items.length) return ''
    const folded = !needle && s.view.collapsed.includes(b.id)
    // Never offer a global batch action on a locally filtered subset.
    const bulk = needle ? '' : b.state === 'needs_you' ? action('dismissAllNeeds', t.dismissAll)
      : b.state === 'finished_unseen' ? action('markAllRead', t.markAllRead) : ''
    return `<section><div class="heading"><button data-bucket="${esc(b.id)}" aria-expanded="${!folded}" ${needle ? 'disabled' : ''}>
      ${icon('arrow')}<strong>${esc(b.title)}</strong> <b>${needle ? items.length : b.totalCount}</b></button>${bulk}</div>
      ${folded ? '' : `<ul>${items.map(r => row(r, locale, t, now)).join('')}</ul>`}</section>`
  }).join('')
  return html || `<p>${needle || s.view.filterState !== 'all' ? t.emptySearch : `${t.empty}<br>${t.emptyHint}`}</p>`
}
