import type {} from '../protocol'
import type { ConsoleSnapshot, ViewSpec } from '../core/model'
import { strings } from '../core/i18n'
import { formatDuration } from '../core/timing'
import { filters, notices, renderList, shell } from './render'
import { CSS } from './styles'

const style = document.createElement('style')
style.textContent = CSS
document.head.append(style)
const root = document.createElement('div')
root.id = 'fleet'
root.innerHTML = shell
document.body.append(root)
const get = (selector: string) => root.querySelector<HTMLElement>(selector)!
const list = get('#fleet-list')
const search = root.querySelector('input')!
const feedback = get('#feedback')
let current: ConsoleSnapshot | undefined
let query = ''
let locale = orca.locale
let t = strings(locale)

function translate() {
  locale = orca.locale
  t = strings(locale)
  document.documentElement.lang = locale
  search.placeholder = t.searchPlaceholder
  search.setAttribute('aria-label', t.searchPlaceholder)
  get('[data-view=session]').textContent = t.viewInbox
  get('[data-view=project]').textContent = t.viewProject
  const refresh = get('[data-action=refresh]')
  refresh.title = t.refresh
  refresh.setAttribute('aria-label', t.refresh)
  get('#undo span').textContent = t.undoLabel
  get('#undo button').textContent = t.undoAction
  list.setAttribute('aria-label', t.listLabel)
  for (const [id, label] of filters) get(`[data-filter=${id}] span`).textContent = t[label]
}

function redraw() {
  if (!current) return
  const active = document.activeElement
  const button = active instanceof HTMLButtonElement && list.contains(active) ? active : null
  const key = button?.closest<HTMLElement>('[data-key]')?.dataset.key
  list.innerHTML = renderList(current, query, locale)
  if (button) {
    const controls = Array.from(list.querySelectorAll('button'))
    const target = controls.find(b => b.dataset.bucket === button.dataset.bucket && b.dataset.action === button.dataset.action &&
      b.closest<HTMLElement>('[data-key]')?.dataset.key === key)
    ;(target ?? list.querySelector<HTMLButtonElement>('.jump') ?? search).focus({ preventScroll: true })
  }
}

function update(s: ConsoleSnapshot) {
  if (current?.epoch === s.epoch && current.revision >= s.revision) return
  const changed = current?.viewHash !== s.viewHash
  current = s
  for (const [id, , count] of filters) {
    const button = get(`[data-filter=${id}]`)
    button.setAttribute('aria-pressed', String(s.view.filterState === id))
    button.querySelector('b')!.textContent = String(s.counts[count])
  }
  for (const id of ['session', 'project']) get(`[data-view=${id}]`).setAttribute('aria-pressed', String(s.view.groupBy === id))
  get('#notice').textContent = notices(s, t)
  get('#undo').hidden = !s.canUndoMarkAll
  list.setAttribute('aria-busy', String(s.partial))
  if (changed) redraw()
}

function failed() { feedback.textContent = t.unavailable }
function sync() { return orca.plugin.request('console.sync', { locale }).then(update, failed) }
function view(patch: Partial<ViewSpec>) { return orca.plugin.request('console.setView', patch).then(update) }

async function click(button: HTMLButtonElement) {
  const { filter, bucket, action, view: mode } = button.dataset
  feedback.textContent = ''
  if (action === 'refresh') {
    await orca.plugin.request('console.refresh')
    return sync()
  }
  if (!current) return
  const match = filters.find(([id]) => id === filter)
  if (match) return view({ filterState: match[0] })
  if (mode === 'session' || mode === 'project') return view({ groupBy: mode })
  if (bucket) {
    const set = new Set(current.view.collapsed)
    if (!set.delete(bucket)) set.add(bucket)
    return view({ collapsed: [...set] })
  }
  const key = button.closest<HTMLElement>('[data-key]')?.dataset.key
  if (action === 'jump' && key) {
    const result = await orca.plugin.request('console.jump', { key })
    if (!result.ok) feedback.textContent = result.reason === 'workspace_missing' ? t.missing : t.openFailed
    else if (result.fallback) feedback.textContent = t.fallback
  } else if (key && (action === 'markRead' || action === 'remove' || action === 'dismiss')) {
    await orca.plugin.request(`console.${action}`, { key })
  } else if (action === 'markAllRead' || action === 'undoMarkAll' || action === 'dismissAllNeeds') {
    await orca.plugin.request(`console.${action}`)
  }
}

root.addEventListener('click', event => {
  const button = event.target instanceof Element && event.target.closest('button')
  if (button) void click(button).catch(failed)
})
search.addEventListener('input', () => {
  if (query === search.value) return
  query = search.value
  redraw()
})
root.addEventListener('keydown', e => {
  if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === '/' && e.target !== search) { e.preventDefault(); search.focus(); return }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const rows = Array.from(list.querySelectorAll<HTMLButtonElement>('.jump'))
  const at = rows.findIndex(b => b === e.target)
  if (e.target !== search && at < 0) return
  e.preventDefault()
  if (e.key === 'ArrowDown') rows[at + 1]?.focus()
  else (rows[at - 1] ?? search).focus()
})

async function density() {
  root.dataset.density = (await orca.settings.get('density')) === 'standard' ? 'standard' : 'compact'
}
translate()
get('#notice').textContent = t.syncPartial
orca.settings.onDidChange(() => { void density().catch(failed) })
void density().catch(failed)
orca.plugin.on('console.update', update)
orca.plugin.on('console.invalidate', () => { void sync() })
void sync()
setInterval(() => {
  if (document.hidden) return
  if (locale !== orca.locale) { translate(); void sync() }
  const now = Date.now()
  list.querySelectorAll<HTMLElement>('[data-since]').forEach(el => {
    const value = formatDuration(now - Number(el.dataset.since), locale)
    if (el.textContent !== value) el.textContent = value
  })
}, 250)
