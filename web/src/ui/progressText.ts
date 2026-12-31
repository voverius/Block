/** "31 May" for a YYYY-MM-DD day. */
export const dayMonth = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })

/** "31 May 2025", for a day of another year. */
export const dayMonthYear = (date: string) => `${dayMonth(date)} ${date.slice(0, 4)}`

/** A weight with one decimal. */
export const kg = (n: number) => n.toFixed(1)
