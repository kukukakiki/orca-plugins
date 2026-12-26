/** Relative time / duration formatting for zh & en (kept identical to orca-activity-trace). */

export function formatDuration(value: number, locale = 'en'): string {
  const zh = /^zh(?:-|$)/i.test(locale)
  if (!Number.isFinite(value) || value < 0) return zh ? '0 毫秒' : '0 ms'
  if (value < 1000) return zh ? `${Math.round(value)} 毫秒` : `${Math.round(value)} ms`
  if (value < 60_000) return `${(value / 1000).toFixed(1)}${zh ? ' 秒' : ' s'}`
  const total = Math.floor(value / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return zh ? `${minutes} 分 ${seconds} 秒` : `${minutes} m ${seconds} s`
}
