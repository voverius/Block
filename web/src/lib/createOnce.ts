/**
 * Single-flight creation per key: saves that arrive while the thing is being made, or before the
 * screen shows it, write to that same thing, in order. `done` once it is on screen.
 */
export function createOnce<T>(patch: (id: string, value: T) => Promise<unknown>) {
  const flights = new Map<string, Promise<string>>()
  return {
    has: (key: string) => flights.has(key),
    done: (key: string) => void flights.delete(key),
    save(
      key: string,
      value: T | undefined,
      create: (value: T | undefined) => Promise<string>,
    ): Promise<string> {
      const prev = flights.get(key)
      if (!prev) {
        const made = create(value)
        flights.set(key, made)
        made.catch(() => flights.delete(key))
        return made
      }
      const next = prev.then(async (id) => {
        if (value !== undefined) await patch(id, value)
        return id
      })
      // A failed write leaves the thing in place for the next one.
      flights.set(
        key,
        next.catch(() => prev),
      )
      return next
    },
  }
}
