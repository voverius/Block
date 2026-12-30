import { useRef, useState } from 'react'
import { leaveAccount, useAccount, useIsMobile } from '../app'
import { accountMenu, type AccountEntry } from '../lib/account'
import { Avatar } from './Avatar'
import { Menu, type MenuItem } from './controls'
import { LogOut, UserRound, Users } from './icons'

/** Whose data this is, always in sight: the avatar and its menu. */
export function AccountButton({
  className,
  onProfile,
  onSwitch,
}: {
  className: string
  onProfile: () => void
  onSwitch: () => void
}) {
  const account = useAccount()
  const phone = useIsMobile()
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const { name, email, entries } = accountMenu(account)
  const items: Record<AccountEntry, MenuItem> = {
    profile: { label: 'Profile', icon: <UserRound size={16} />, onClick: onProfile },
    switch: { label: 'Switch user', icon: <Users size={16} />, onClick: onSwitch },
    signout: {
      label: 'Sign out',
      icon: <LogOut size={16} />,
      onClick: () => void leaveAccount(),
    },
  }
  const label = name ?? 'Account'
  return (
    <>
      <button
        ref={btn}
        className={className}
        aria-label={name ? `Account of ${name}` : label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Avatar person={account.person} />
      </button>
      {open && (
        <Menu
          label={label}
          anchor={btn}
          onClose={() => setOpen(false)}
          items={entries.map((e) => items[e])}
          header={
            // On phones the name is the title of the sheet.
            (email || (name && !phone)) && (
              <div className="cm-title cm-who">
                {!phone && <strong>{name}</strong>}
                {email && <span>{email}</span>}
              </div>
            )
          }
        />
      )}
    </>
  )
}
