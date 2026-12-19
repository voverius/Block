/** "1h 5m"; whole minutes are cut off, or rounded to the nearest one with `round`. */
export function formatDuration(ms: number, round = false): string {
  const min = Math.max(0, ms) / 60_000
  const totalMin = round ? Math.round(min) : Math.floor(min)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h === 0) return `${m}m`
  return m === 0 ? `${h}h` : `${h}h ${m}m`
}

export function formatClock(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Value for <input type="datetime-local"> in local time. */
export function toLocalInput(ms: number | null): string {
  if (ms === null) return ''
  const d = new Date(ms)
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` +
    `T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  )
}

export function fromLocalInput(v: string): number | null {
  if (!v) return null
  const t = new Date(v).getTime()
  return Number.isNaN(t) ? null : t
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** "Wed, Dec 9" in local time. */
export function formatDayHeader(ms: number): string {
  const d = new Date(ms)
  return `${DAY_NAMES[d.getDay()]}, ${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`
}

/** "16:58" in local time. */
export function formatTimeOfDay(ms: number): string {
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/** Value for <input type="date"> in local time. */
export function toDateInput(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** "2025-12-04": the ISO day of list and board date cells, like ClickUp's. */
export const isoDate = toDateInput

/** Local midnight of an <input type="date"> value. */
export function fromDateInput(v: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null
}

/** "00:00" ... "23:45" for time pickers. */
export function slotTimes(): string[] {
  return Array.from({ length: 96 }, (_, i) => `${pad2(Math.floor(i / 4))}:${pad2((i % 4) * 15)}`)
}

/** "2026-12-09", "Wed, Dec 9", "Dec 9" or "Dec 9 2026" as a YYYY-MM-DD value, else null. */
export function parseDayText(text: string, refMs: number): string | null {
  const t = text.trim().toLowerCase()
  if (fromDateInput(t) !== null) return t
  const m = /^(?:[a-z]{3},?\s+)?([a-z]{3})[a-z]*\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(t)
  const month = m ? MONTH_NAMES.findIndex((n) => n.toLowerCase() === m[1]) : -1
  if (!m || month < 0) return null
  const year = m[3] ? Number(m[3]) : new Date(refMs).getFullYear()
  const d = new Date(year, month, Number(m[2]))
  if (d.getMonth() !== month) return null
  return toDateInput(d.getTime())
}

// --- money and labour hours (Budget) -------------------------------------------------------

const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
const symbol = (currency: string) => (currency === 'EUR' ? '€' : `${currency} `)

/** "€15,190": whole euros, no cents, the one money style of the app. Cents are in data. */
export function formatMoney(cents: number, currency = 'EUR'): string {
  const whole = Math.round(Math.abs(cents) / 100)
  const sign = cents < 0 && whole > 0 ? '-' : ''
  return `${sign}${symbol(currency)}${group(whole)}`
}

/** "€1,234.50": like `formatMoney` but keeps the cents when there are any (detail views). */
export function formatMoneyExact(cents: number, currency = 'EUR'): string {
  const abs = Math.abs(Math.round(cents))
  const frac = abs % 100
  const text = `${group(Math.floor(abs / 100))}${frac ? `.${String(frac).padStart(2, '0')}` : ''}`
  return `${cents < 0 ? '-' : ''}${symbol(currency)}${text}`
}

/** "31h": labour hours, whole hours; a stored fraction keeps up to two decimals ("30.5h"). */
export function formatLabourHours(hours: number): string {
  const [whole = '0', frac] = String(Number(hours.toFixed(2))).split('.')
  return `${group(Number(whole))}${frac ? `.${frac}` : ''}h`
}

/** "30h 47m": exact tracked hours as a duration. */
export const formatHoursExact = (hours: number) => formatDuration(hours * 3_600_000, true)
