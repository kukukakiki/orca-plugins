import type { ConsoleSnapshot, ProjectedRow } from '../core/model'
import { strings, type Strings } from '../core/i18n'
import { formatAgo, formatClock, formatDuration } from '../core/timing'
import { agentAvatar, curveLoader, icon } from './icons'

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export const summary = [
  ['needs_you', 'filterNeeds', 'needsYou'],
  ['finished_unseen', 'filterUnread', 'unread'],
  ['running', 'filterRunning', 'running']
] as const

export const shell = `<header>
  <nav>${summary.map(([id]) => `<button data-section="${id}" disabled><span></span><b>0</b></button>`).join('')}</nav>
  <div class="tools"><label>${icon('search')}<input type="search" autocomplete="off" spellcheck="false"></label>
    <button data-action="refresh">${icon('refresh')}</button>
  </div>
  <div role="status"><div id="notice"></div>
    <div id="undo" hidden><span></span> <button data-action="undoMarkAll"></button></div>
  </div>
</header><main id="fleet-list"></main><div id="feedback" role="status" class="toast"></div>`

export function notices(s: ConsoleSnapshot, t: Strings) {
  return [s.partial && t.syncPartial, s.truncated && t.syncTruncated, s.rowsTruncated && t.rowsTruncated,
    s.storageDegraded && t.syncDegraded].filter(Boolean).join(' ')
}

function action(id: string, label: string, svg?: string) {
  return `<button data-action="${id}" title="${esc(label)}" aria-label="${esc(label)}">${svg ?? esc(label)}</button>`
}

function row(r: ProjectedRow, locale: string, t: Strings, now: number) {
  const tags = [r.isRemote && t.remoteTag, r.isHiddenProject && t.hiddenTag, r.isFocusedWorkspace && t.focusedTag]
    .filter(Boolean).map(tag => `<small>${tag}</small>`).join('')
  const context = [[r.projectName, r.workspaceName].filter(Boolean).join(' / '), r.branch].filter(Boolean).join(' · ')
  const stats = r.history
  const metadata = [stats && stats.messageCount + ' ' + t.messages,
    r.terminalCount ? r.terminalCount + ' ' + t.terminals : ''].filter(Boolean).join(' · ')
  const label = [r.agent, r.title, context, r.reasonText, metadata, formatClock(r.sinceAt, locale),
    stats && stats.totalTokens + ' ' + t.tokens,
    stats?.createdAt && t.created + ': ' + formatClock(stats.createdAt, locale),
    stats && t.updated + ': ' + formatClock(stats.updatedAt, locale)].filter(Boolean).join(' · ')
  const live = r.state === 'running' || r.state === 'needs_you'
  const time = (live ? formatDuration : formatAgo)(now - r.sinceAt, locale)
  const offline = r.target === 'unresolved'
  const tone = r.state === 'finished_unseen' ? r.outcome ?? 'unconfirmed' : r.state
  const tool = offline ? (r.canRemove ? action('remove', t.remove, icon('close')) : '')
    : r.state === 'finished_unseen' || r.state === 'needs_you' ? action('markRead', t.markRead, icon('check')) : ''
  return `<li data-key="${esc(r.key)}" class="${tone}">
    <button class="jump" data-action="jump" data-target="${r.target}" title="${esc(label)}" aria-label="${esc(t.open + ': ' + [r.agent, r.title, context, r.reasonText].filter(Boolean).join(' · '))}">
      ${agentAvatar(r.agent ?? '')}<strong>${esc(r.title)}</strong>
      <time data-since="${r.sinceAt}" data-mode="${live ? 'elapsed' : 'ago'}">${time}</time>
      <span class="context"><span>${esc(context)}</span>${tags}</span>
      <span class="details"><span class="reason">${r.state === 'running' ? curveLoader('lemniscate', 16) : ''}${esc(r.reasonText)}</span>${offline ? `<small class="error">${t.offline}</small>` : ''}<span>${esc(metadata)}</span></span>
    </button>${tool}<span class="response" role="status"></span>
  </li>`
}

export function renderList(s: ConsoleSnapshot, query: string, locale: string, now = Date.now(),
  collapsed: ReadonlySet<string> = new Set(['acknowledged'])): string {
  const t = strings(locale)
  const needle = query.trim().toLowerCase()
  const html = s.buckets.map(b => {
    const items = b.items.filter(r => !needle || [b.title, r.workspaceName, r.projectName, r.branch, r.agent, r.title, r.reasonText]
      .some(v => v?.toLowerCase().includes(needle)))
    if (!items.length) return ''
    const folded = !needle && collapsed.has(b.id)
    const bulk = !needle && b.id === 'finished_unseen' && items.some(r => r.target !== 'unresolved')
      ? action('markAllRead', t.markAllRead) : ''
    return `<section data-id="${b.id}"><div class="heading"><button data-bucket="${b.id}" aria-expanded="${!folded}" ${needle ? 'disabled' : ''}>
      ${icon('arrow')}<strong>${esc(b.title)}</strong><b>${needle ? items.length : b.totalCount}</b></button>${bulk}</div>
      <ul${folded ? ' hidden' : ''}>${items.map(r => row(r, locale, t, now)).join('')}</ul></section>`
  }).join('')
  return html || (s.partial
    ? `<div class="sync-empty">${curveLoader('rose', 36)}<span>${t.syncPartial}</span></div>`
    : `<p>${needle ? t.emptySearch : `<strong>${t.empty}</strong><br>${t.emptyHint}`}</p>`)
}
