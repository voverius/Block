/**
 * A request made elsewhere (the Overview of a new person) for the Folders tree to start naming a
 * space. The tree is not on screen yet then, so it takes the request when it appears.
 */
let asked = false

export function askNewSpace(): void {
  asked = true
}

/** Takes the request (once). */
export function takeNewSpace(): boolean {
  const was = asked
  asked = false
  return was
}
