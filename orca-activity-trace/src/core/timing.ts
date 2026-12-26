export function formatDuration(value: number, locale = 'en'): string {
  if (!Number.isFinite(value)) return '—'
  const ms = Math.max(0, Math.floor(value)), zh = /^zh(?:-|$)/i.test(locale)
  const sec = zh ? '秒' : 's'
  if (ms < 1000) return ms + (zh ? '毫秒' : 'ms')
  if (ms < 60000) return (Math.floor(ms / 100) / 10) + sec
  const rest = Math.floor(ms / 1000) % 60
  return Math.floor(ms / 60000) + (zh ? '分' : 'm') + (rest ? ` ${rest}${sec}` : '')
}
