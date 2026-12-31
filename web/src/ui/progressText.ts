/** "31 May" for a YYYY-MM-DD day. */
export const dayMonth = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })

/** A weight with one decimal. */
export const kg = (n: number) => n.toFixed(1)
