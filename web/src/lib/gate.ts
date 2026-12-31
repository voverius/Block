/**
 * Opens the sign-in page that stands in front of Block, such as Cloudflare Access. The app itself
 * comes from the device's own copy and never meets that page, so this goes to an address that only
 * the server answers; it leads back to the page `hash` names.
 */
export const gateUrl = (hash: string) => `/api/open?at=${encodeURIComponent(hash)}`

const PASSED_KEY = 'block.gate'
const AGAIN_MS = 60_000

/** Goes there, by itself (`auto`) only once a minute: false when it has just been. */
export function passGate(auto = false): boolean {
  const last = Number(sessionStorage.getItem(PASSED_KEY))
  if (auto && Date.now() - last < AGAIN_MS) return false
  sessionStorage.setItem(PASSED_KEY, String(Date.now()))
  window.location.assign(gateUrl(window.location.hash))
  return true
}
