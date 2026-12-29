/**
 * This build's number: the unix time (seconds) the bundle was built, baked in by Vite
 * (`__BUILD_ID__`). The server refuses writes from a build older than its minimum; 0 outside a
 * real build (tests, dev server), which the server only accepts when it sets no minimum.
 */
declare const __BUILD_ID__: number | undefined

export const BUILD_ID: number = typeof __BUILD_ID__ === 'number' ? __BUILD_ID__ : 0

/** The version of Block this bundle belongs to, such as `0.1.0`; set by Vite from `Cargo.toml`. */
declare const __VERSION__: string

export const VERSION: string = __VERSION__
