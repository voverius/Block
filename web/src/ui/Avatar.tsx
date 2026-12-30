import { colorOf, initialOf } from '../lib/account'
import type { Person } from '../lib/person'
import { UserRound } from './icons'

/** A person as a circle with their first letter on their colour; without a name, a grey figure. */
export function Avatar({ person, size = 28 }: { person: Person | null; size?: number }) {
  const letter = person && initialOf(person.name)
  return (
    <span
      className={letter ? 'who-av named' : 'who-av'}
      aria-hidden
      style={{
        width: size,
        height: size,
        fontSize: size / 2,
        background: letter ? colorOf(person.color) : undefined,
      }}
    >
      {letter || <UserRound size={size * 0.6} />}
    </span>
  )
}
