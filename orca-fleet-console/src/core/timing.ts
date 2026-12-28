/** Relative time & elapsed duration formatting for zh & en. */

export function formatDuration(value: number, locale = 'en'): string {
  const zh = /^zh(?:-|$)/i.test(locale)
  if (!Number.isFinite(value) || value < 0) return zh ? '0 秒' : '0s'
  const total = Math.floor(value / 1000)
  if (total < 60) return zh ? `${total} 秒` : `${total}s`
  const minutes = Math.floor(total / 60)
  if (minutes < 60) {
    const seconds = total % 60
    return zh ? `${minutes} 分 ${seconds} 秒` : `${minutes}m ${seconds}s`
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    const remMin = minutes % 60
    return zh ? `${hours} 小时 ${remMin} 分` : `${hours}h ${remMin}m`
  }
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return zh ? `${days} 天 ${remHours} 小时` : `${days}d ${remHours}h`
}

export function formatAgo(value: number, locale = 'en'): string {
  const zh = /^zh(?:-|$)/i.test(locale)
  if (!Number.isFinite(value) || value < 60_000) return zh ? '刚刚' : 'just now'
  const minutes = Math.floor(value / 60_000)
  if (minutes < 60) return zh ? `${minutes} 分钟前` : `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return zh ? `${hours} 小时前` : `${hours}h ago`
  const days = Math.floor(hours / 24)
  return zh ? `${days} 天前` : `${days}d ago`
}

export function formatClock(at: number, locale = 'en'): string {
  if (!Number.isFinite(at) || at <= 0 || at > 8.64e15) return ''
  try {
    return new Intl.DateTimeFormat(locale, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(at)
  } catch {
    return new Date(at).toISOString().slice(5, 16).replace('T', ' ')
  }
}
