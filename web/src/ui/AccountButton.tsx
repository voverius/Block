import { useAccount } from '../app'
import { Avatar } from './Avatar'

/** Whose data this is, always in sight, and the one way to Settings, where one also logs out. */
export function AccountButton({
  className,
  current,
  onOpen,
  named,
}: {
  className: string
  /** Settings is what is shown. */
  current: boolean
  onOpen: () => void
  /** Says where it leads under the avatar. */
  named?: boolean
}) {
  const { person } = useAccount()
  return (
    <button
      className={`${className}${current ? ' on' : ''}`}
      aria-label={person?.name ? `Settings of ${person.name}` : 'Settings'}
      title="Settings"
      aria-current={current ? 'page' : undefined}
      onClick={onOpen}
    >
      <Avatar person={person} />
      {named && <span className="rail-name">Settings</span>}
    </button>
  )
}
