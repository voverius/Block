/** Finding by name, in the exercises and the food: forgiving about how a name is written. */

/** The words of a text, without case, accents or a plural s. */
const words = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    // "abs" stays: cut to "ab" it would find every cable.
    .map((w) => (w.length > 2 && w !== 'abs' ? w.replace(/(?<!s)s$/, '') : w))

/**
 * Whether a text holds what was typed, however either joins its words: "pull up" finds Pullups.
 * More than one typed word has to start where a word starts, so "t bar" is no "bent barbell".
 */
export function finds(query: string): (text: string) => boolean {
  const typed = words(query)
  const wanted = typed.join('')
  return (text) => {
    const has = words(text)
    if (typed.length < 2) return has.join('').includes(wanted)
    return has.some((_, i) => has.slice(i).join('').startsWith(wanted))
  }
}
