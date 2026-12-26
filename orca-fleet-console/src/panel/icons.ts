const paths = {
  refresh: 'M14 7a6 6 0 1 0-1 4M14 3v4h-4',
  check: 'm2 8 4 4 8-9',
  close: 'm4 4 8 8m0-8-8 8',
  arrow: 'm6 3 5 5-5 5',
  search: 'M11 6.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM10 10l4 4'
}

export function icon(name: keyof typeof paths): string {
  return `<svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`
}
