import type {} from '../protocol'
import type { ConsoleSnapshot } from '../core/model'
import { strings } from '../core/i18n'
import { formatAgo, formatDuration } from '../core/timing'
import { summary, notices, renderList, shell } from './render'
import { curveLoader, icon } from './icons'
import { patchList } from './patch'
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
const refresh = root.querySelector<HTMLButtonElement>('[data-action=refresh]')!
const collapsed = new Set(['acknowledged'])
let current: ConsoleSnapshot | undefined
let locale = orca.locale
let t = strings(locale)
let pressed = false
let pending = false
let opening = false
let feedbackTimer: ReturnType<typeof setTimeout> | undefined

function translate() {
  locale = orca.locale
  t = strings(locale)
  document.documentElement.lang = locale
  search.placeholder = t.searchPlaceholder
  search.setAttribute('aria-label', t.searchPlaceholder)
  refresh.title = t.refresh
  refresh.setAttribute('aria-label', t.refresh)
  get('#undo span').textContent = t.undoLabel
  get('#undo button').textContent = t.undoAction
  list.setAttribute('aria-label', t.listLabel)
  for (const [id, label] of summary) get(`[data-section=${id}] span`).textContent = t[label]
}

function redraw() {
  if (!current) return
  if (pressed) { pending = true; return }
  pending = false
  patchList(list, renderList(current, search.value, locale, Date.now(), collapsed))
}

// A row may move to another section between pointerdown and click.
list.addEventListener('pointerdown', () => { pressed = true })
function release() {
  pressed = false
  if (pending) redraw()
}
window.addEventListener('pointerup', () => { if (pressed) setTimeout(release, 0) }, true)
window.addEventListener('pointercancel', release)
window.addEventListener('blur', release)

function update(s: ConsoleSnapshot) {
  if (current?.epoch === s.epoch && current.revision >= s.revision) return
  const changed = current?.epoch !== s.epoch || current.viewHash !== s.viewHash || current.partial !== s.partial
  current = s
  for (const [id, , count] of summary) {
    const button = root.querySelector<HTMLButtonElement>(`[data-section=${id}]`)!
    button.disabled = !s.counts[count]
    button.querySelector('b')!.textContent = String(s.counts[count])
  }
  get('#notice').textContent = notices(s, t)
  get('#undo').hidden = !s.canUndoMarkAll
  list.setAttribute('aria-busy', String(s.partial))
  if (changed) redraw()
}

function message(text: string, error = false, row?: HTMLElement | null) {
  const output = row?.isConnected ? row.querySelector<HTMLElement>('.response')! : feedback
  if (output === feedback) {
    clearTimeout(feedbackTimer)
    feedbackTimer = text ? setTimeout(() => { feedback.textContent = ''; feedback.classList.remove('error') }, 2200) : undefined
  }
  output.classList.toggle('error', error)
  if (output.textContent !== text) output.textContent = text
}
function failed() { message(t.unavailable, true) }
function sync() { return orca.plugin.request('console.sync', { locale }).then(update, failed) }

async function click(button: HTMLButtonElement) {
  const { section, bucket, action } = button.dataset
  if (opening && action === 'jump') return
  message('')
  list.querySelectorAll('.response:not(:empty)').forEach(el => { el.textContent = '' })
  if (action === 'refresh') {
    if (refresh.disabled) return
    refresh.disabled = true
    refresh.innerHTML = curveLoader('rose', 16)
    message(t.syncPartial)
    const minSpin = new Promise(r => setTimeout(r, 500))
    try {
      const [result] = await Promise.all([orca.plugin.request('console.refresh'), minSpin])
      message(result.ok ? t.refreshed : t.syncTruncated, !result.ok)
      await sync()
    } finally { refresh.disabled = false; refresh.innerHTML = icon('refresh') }
    return
  }
  if (section) {
    collapsed.delete(section)
    if (!list.querySelector(`[data-id="${section}"]`)) search.value = ''
    redraw()
    list.querySelector(`[data-id="${section}"]`)?.scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'start'
    })
    return
  }
  if (bucket) {
    if (!collapsed.delete(bucket)) collapsed.add(bucket)
    redraw()
    return
  }
  const row = button.closest<HTMLElement>('[data-key]')
  const key = row?.dataset.key
  if (action === 'jump' && key) {
    opening = true
    row?.classList.add('opening')
    try {
      const result = await orca.plugin.request('console.jump', { key })
      if (!result.ok) {
        const reason = result.reason === 'syncing' ? t.syncingHint : result.reason === 'workspace_missing' ? t.missing : t.openFailed
        message(reason, true, row)
      } else {
        message('', false, row)
        message(result.method === 'terminal' ? t.focused : t.fallback)
        if (result.markedRead) await sync()
      }
    } catch { message(t.openFailed, true, row) }
    finally { opening = false; row?.classList.remove('opening') }
  } else if (key && (action === 'markRead' || action === 'remove')) {
    const result = await orca.plugin.request(`console.${action}`, { key })
    if (!result.ok) return failed()
    message(action === 'remove' ? t.removed : t.read)
    await sync()
  } else if (action === 'markAllRead' || action === 'undoMarkAll') {
    await orca.plugin.request(`console.${action}`)
    await sync()
  }
}

root.addEventListener('click', event => {
  const button = event.target instanceof Element && event.target.closest('button')
  if (button) void click(button).catch(failed)
  if (pressed) release()
})
search.addEventListener('input', redraw)
document.addEventListener('keydown', e => {
  if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === '/' && e.target !== search) { e.preventDefault(); search.focus(); return }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  const rows = Array.from(list.querySelectorAll<HTMLButtonElement>('ul:not([hidden]) .jump'))
  const at = rows.findIndex(b => b === e.target)
  if (e.target !== search && at < 0) return
  e.preventDefault()
  if (e.key === 'ArrowDown') rows[at + 1]?.focus()
  else (rows[at - 1] ?? search).focus()
})

translate()
get('#notice').textContent = t.syncPartial
orca.plugin.on('console.update', update)
orca.plugin.on('console.invalidate', () => { void sync() })
window.addEventListener('focus', () => { void sync() })
void sync()
setInterval(() => {
  if (document.hidden) return
  if (locale !== orca.locale) { translate(); redraw(); void sync() }
  const now = Date.now()
  list.querySelectorAll<HTMLElement>('[data-since]').forEach(el => {
    const elapsed = now - Number(el.dataset.since)
    const value = el.dataset.mode === 'ago' ? formatAgo(elapsed, locale) : formatDuration(elapsed, locale)
    if (el.textContent !== value) el.textContent = value
  })
}, 1000)
