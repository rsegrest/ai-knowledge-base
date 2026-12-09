/** The local calendar date as YYYY-MM-DD. toISOString() gives the UTC date, which is tomorrow's in the evening in the Americas. */
export function localDate(d: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** The local month as YYYY-MM. */
export function localMonth(d: Date = new Date()): string {
  return localDate(d).slice(0, 7)
}
