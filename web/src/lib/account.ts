/** How a person shows on screen: the avatar and what its menu offers. */
import { ACCENTS } from './accent'
import type { Account } from './person'

/** The fill of someone's avatar, which carries white text. */
export const colorOf = (color: string | undefined): string =>
  (ACCENTS.find((a) => a.id === color) ?? ACCENTS[0]!).swatch

/** The first letter of a name, as its reader counts letters, in upper case. */
export function initialOf(name: string): string {
  const first = new Intl.Segmenter().segment(name.trim())[Symbol.iterator]().next()
  return first.done ? '' : first.value.segment.toLocaleUpperCase()
}

export type AccountEntry = 'profile' | 'logout'

/** Whether one picks who is using Block, which is only where nobody signs in. */
export const canChoose = ({ people, signedIn }: Account) => people.length > 1 && !signedIn

/** Whether there is a way out: of the sign-in, or to the choice of person. */
export const canLeave = (account: Account) => account.signedIn || canChoose(account)

/** Google comes back to one address only, so what it is asked for starts there. */
export const atGoogleAddress = ({ google }: Account) => google?.url === window.location.origin

export function accountMenu(account: Account): {
  name: string | null
  email: string | null
  entries: AccountEntry[]
} {
  return {
    name: account.person?.name ?? null,
    email: account.email,
    entries: ['profile', ...(canLeave(account) ? ['logout' as const] : [])],
  }
}
