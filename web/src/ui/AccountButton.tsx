import { useRef, useState } from 'react'
import { leaveAccount, useAccount } from '../app'
import { accountMenu, type AccountEntry } from '../lib/account'
import { Avatar } from './Avatar'
import { Menu, type MenuItem } from './controls'
import { Settings as Gear, LogOut, UserRound, Users } from './icons'

/** Whose data this is, always in sight: the avatar and its menu. */
export function AccountButton({
  className,
  onProfile,
  onSwitch,
  only,
}: {
  className: string
  onProfile: () => void
  onSwitch: () => void
  /** The phone, where this is the one way to Settings, which the profile is the top of. */
  only?: boolean
}) {
  const account = useAccount()
  const btn = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const { name, email, entries } = accountMenu(account)
  const items: Record<AccountEntry, MenuItem> = {
    profile: only
      ? { label: 'Settings', icon: <Gear size={16} />, onClick: onProfile }
      : { label: 'Profile', icon: <UserRound size={16} />, onClick: onProfile },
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
          label="Account"
          anchor={btn}
          onClose={() => setOpen(false)}
          items={entries.map((e) => items[e])}
          header={
            (name || email) && (
              <div className="cm-title cm-who">
                <Avatar person={account.person} size={32} />
                <span>
                  {name && <strong>{name}</strong>}
                  {email && <span>{email}</span>}
                </span>
              </div>
            )
          }
        />
      )}
    </>
  )
}
