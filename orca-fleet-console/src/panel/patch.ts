// Preserve the actual button under a pointer or keyboard focus across snapshots.
function siblingKey(el: HTMLElement, seen: Map<string, number>) {
  const d = el.dataset
  const base = d.key ?? d.id ?? d.section ?? d.action ?? d.bucket
  if (base) return base
  const cls = el.getAttribute?.('class') || (typeof el.className === 'string' ? el.className : '')
  const kind = cls ? `${el.tagName}.${cls}` : el.tagName
  const index = seen.get(kind) ?? 0
  seen.set(kind, index + 1)
  return `${kind}#${index}`
}

export function patchChildren(parent: HTMLElement, next: ParentNode) {
  const oldSeen = new Map<string, number>()
  const nextSeen = new Map<string, number>()
  const old = new Map(Array.from(parent.children, el => [siblingKey(el as HTMLElement, oldSeen), el as HTMLElement]))
  let cursor = parent.firstElementChild
  for (const fresh of Array.from(next.children) as HTMLElement[]) {
    const key = siblingKey(fresh, nextSeen)
    const node = old.get(key)
    if (!node) {
      parent.insertBefore(fresh, cursor)
      continue
    }
    old.delete(key)
    if (node !== cursor) parent.insertBefore(node, cursor)
    cursor = node.nextElementSibling
    if (node.classList.contains('response')) continue
    for (const name of node.getAttributeNames()) {
      if (!fresh.hasAttribute(name)) node.removeAttribute(name)
    }
    for (const { name, value } of Array.from(fresh.attributes)) {
      if (node.getAttribute(name) !== value) node.setAttribute(name, value)
    }
    if (node.tagName === 'svg' || node.tagName === 'SVG') {
      if (node.innerHTML !== fresh.innerHTML) node.innerHTML = fresh.innerHTML
    } else if (!node.firstElementChild && !fresh.firstElementChild) {
      if (node.tagName === 'BUTTON' || node.tagName === 'P') {
        if (node.innerHTML !== fresh.innerHTML) node.innerHTML = fresh.innerHTML
      } else if (node.textContent !== fresh.textContent) {
        node.textContent = fresh.textContent
      }
    } else patchChildren(node, fresh)
  }
  for (const node of old.values()) node.remove()
}

export function patchList(list: HTMLElement, html: string) {
  const doc = list.ownerDocument
  const active = doc.hasFocus() ? doc.activeElement as HTMLElement | null : null
  const template = doc.createElement('template')
  template.innerHTML = html
  patchChildren(list, template.content)
  if (active && list.contains(active) && doc.hasFocus() && doc.activeElement === doc.body) {
    active.focus({ preventScroll: true })
  }
}
