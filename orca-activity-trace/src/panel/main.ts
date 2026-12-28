import '../protocol'
import type { TraceSnapshot } from '../core/model'
import { strings } from '../core/i18n'
import { formatDuration } from '../core/timing'
import { CSS } from './styles'
import { curveLoader } from './icons'
import { UiState, esc, render } from './render'
import { PanelSync } from './sync'

const style = document.createElement('style')
style.textContent = CSS
document.head.appendChild(style)
const root = document.createElement('div')
document.body.appendChild(root)
let t = strings(orca.locale)
const loadingView = () => `<main><div class="empty">${curveLoader('rose', 36)}<p>${esc(t.loading)}</p></div></main>`
root.innerHTML = loadingView()
let snapshot: TraceSnapshot | undefined
const COLLAPSED_KEY = 'activity-trace.collapsed'
function loadCollapsed() {
  const set = new Set<string>()
  try {
    const saved = JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]')
    if (Array.isArray(saved)) for (const k of saved) if (typeof k === 'string') set.add(k)
  } catch {}
  return set
}
let ui = new UiState()
ui.collapsed = loadCollapsed()
const detailTokens = new Map<string, symbol>()
function saveCollapsed() {
  try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...ui.collapsed].slice(-200))) } catch {}
}

function draw() {
  if (!snapshot) return
  const active = document.hasFocus() ? document.activeElement as HTMLElement | null : null
  root.innerHTML = render(snapshot, ui, orca.locale)
  if (!active?.dataset.action || !document.hasFocus()) return
  const buttons = root.querySelectorAll<HTMLElement>('button')
  for (let i = 0; i < buttons.length; i++) {
    const b = buttons[i]
    if (b.dataset.action === active.dataset.action && b.dataset.key === active.dataset.key) {
      b.focus({ preventScroll: true })
      break
    }
  }
}
function message(text: string) {
  ui.message = text
  if (!snapshot) root.innerHTML = `<main><aside role="status"><span>${esc(text)}</span> <button data-action="retry">${esc(t.retryBtn)}</button></aside></main>`
  else draw()
}
async function details(id: string) {
  const state = ui, token = Symbol()
  detailTokens.set(id, token)
  state.details.set(id, undefined)
  try {
    const result = await orca.plugin.request('trace.detail', { id })
    if (ui === state && detailTokens.get(id) === token && state.details.has(id)) {
      state.details.set(id, result)
      draw()
    }
  } catch {
    if (ui === state && detailTokens.get(id) === token) {
      state.details.delete(id)
      state.message = t.failed
      draw()
    }
  }
}
const sync = new PanelSync(cursor => orca.plugin.request('trace.sync', { ...cursor, locale: orca.locale }), next => {
  if (snapshot?.demo !== next.demo) {
    ui = new UiState()
    detailTokens.clear()
    if (!next.demo) ui.collapsed = loadCollapsed()
  } else if (snapshot?.epoch !== next.epoch) {
    ui.details.clear()
    detailTokens.clear()
    ui.confirm = false
  }
  const hadMessage = Boolean(ui.message)
  if (hadMessage) ui.message = ''
  const rows = next.streams.flatMap(s => s.rows)
  const turns = new Set(rows.map(r => r.turn))
  for (const id of ui.expanded.keys()) if (!turns.has(id)) ui.expanded.delete(id)
  const previous = ui.details.size ? snapshot?.streams.flatMap(s => s.rows) : undefined
  for (const id of ui.details.keys()) {
    const row = rows.find(r => r.id === id), prior = previous?.find(r => r.id === id)
    if (!row) { ui.details.delete(id); detailTokens.delete(id) }
    else if (prior?.status !== row.status || prior.end !== row.end || prior.exitCode !== row.exitCode) void details(id)
  }
  if (snapshot !== next || hadMessage) { snapshot = next; draw() }
}, () => message(t.retry))

async function click(button: HTMLElement) {
  const { action, key = '' } = button.dataset
  if (action === 'retry') {
    ui.message = ''
    if (!snapshot) root.innerHTML = loadingView()
    else draw()
    return sync.pull()
  }
  if (!snapshot) return
  ui.message = ''
  ui.confirm = action === 'reset' && !ui.confirm
  switch (action) {
    case 'card':
      if (ui.collapsed.has(key)) ui.collapsed.delete(key)
      else ui.collapsed.add(key)
      if (!snapshot.demo) saveCollapsed()
      break
    case 'archive':
      ui.archiveOpen = !ui.archiveOpen
      break
    case 'collapseAll': {
      const targetStreams = ui.archiveOpen ? snapshot.streams : snapshot.streams.filter(st => !st.archived)
      const allCollapsed = targetStreams.length > 0 && targetStreams.every(st => ui.collapsed.has(st.key))
      if (allCollapsed) {
        for (const st of targetStreams) ui.collapsed.delete(st.key)
      } else {
        for (const st of targetStreams) ui.collapsed.add(st.key)
        ui.expanded.clear()
        ui.details.clear()
        detailTokens.clear()
      }
      if (!snapshot.demo) saveCollapsed()
      break
    }
    case 'fold': ui.expanded.set(key, button.getAttribute('aria-expanded') !== 'true'); break
    case 'detail':
      if (ui.details.has(key)) { ui.details.delete(key); detailTokens.delete(key) }
      else void details(key)
      break
    case 'focus':
      button.blur()
      if (!(await orca.plugin.request('trace.focus', { key })).focused) message(t.noFocus)
      return
    case 'clear':
      ui.collapsed.clear()
      ui.archiveOpen = false
      detailTokens.clear()
      saveCollapsed()
      await orca.plugin.request('trace.reset')
      return sync.pull()
  }
  draw()
}
root.addEventListener('click', e => {
  const button = (e.target as HTMLElement).closest<HTMLElement>('button[data-action]')
  if (button) void click(button).catch(() => message(t.failed))
})
window.addEventListener('keydown', e => {
  if (e.key === 'Escape' && ui.confirm) { ui.confirm = false; draw() }
})
// Register both listeners before the first request, including on frame reload.
orca.plugin.on('trace.delta', d => sync.delta(d))
orca.plugin.on('trace.invalidate', () => void sync.pull())
void sync.pull()
window.addEventListener('focus', () => void sync.pull())
setInterval(() => {
  const language = strings(orca.locale)
  if (language !== t) { t = language; draw(); void sync.pull() }
  const now = Date.now()
  root.querySelectorAll<HTMLElement>('[data-since]').forEach(el => {
    el.textContent = formatDuration(now - Number(el.dataset.since), orca.locale)
  })
}, 250)
