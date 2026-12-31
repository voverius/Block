/**
 * Whether Block is closed on this device: somebody has to sign in before anything of it shows,
 * also without a connection. Kept for the device, never per person; every tab follows it.
 */
const LOCK_KEY = 'block.locked'

export function isLocked(): boolean {
  try {
    return localStorage.getItem(LOCK_KEY) !== null
  } catch {
    return false
  }
}

export function setLocked(yes: boolean): void {
  try {
    if (yes) localStorage.setItem(LOCK_KEY, 'true')
    else if (isLocked()) localStorage.removeItem(LOCK_KEY)
  } catch {
    // Without storage nothing is kept here to be shown either.
  }
}
