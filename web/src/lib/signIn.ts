/**
 * Opens the sign-in page that stands in front of Block, such as Cloudflare Access. The app itself
 * comes from the device's own copy and never meets that page, so this goes to an address that only
 * the server answers; it leads back to the page `hash` names.
 */
export const signInUrl = (hash: string) => `/api/open?at=${encodeURIComponent(hash)}`

export const signIn = () => window.location.assign(signInUrl(window.location.hash))
