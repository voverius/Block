import { useEffect, useState } from 'react'
import { colorOf, initialOf } from '../lib/account'
import type { Person } from '../lib/person'
import { pictureUrl } from '../lib/picture'
import { UserRound } from './icons'

/**
 * A person as a circle: their picture, or their first letter on their colour while they have none
 * or it cannot be had. Without a name, a grey figure.
 */
export function Avatar({ person, size = 28 }: { person: Person | null; size?: number }) {
  const url = pictureUrl(person)
  const [missing, setMissing] = useState<string | null>(null)
  useEffect(() => {
    if (!missing) return
    const again = () => setMissing(null)
    window.addEventListener('online', again)
    return () => window.removeEventListener('online', again)
  }, [missing])
  const pictured = url !== null && url !== missing
  const letter = person && initialOf(person.name)
  return (
    <span
      className={letter && !pictured ? 'who-av named' : 'who-av'}
      aria-hidden
      style={{
        width: size,
        height: size,
        fontSize: size / 2,
        background: letter && !pictured ? colorOf(person.color) : undefined,
      }}
    >
      {pictured ? (
        <img src={url} alt="" draggable={false} onError={() => setMissing(url)} />
      ) : (
        letter || <UserRound size={size * 0.6} />
      )}
    </span>
  )
}
