import { Fragment } from 'react'
import { DeskMark } from '../desk/Desk'
import type { NavEntry, NavView } from './useNav'

interface Props {
  groups: NavView[]
  /** The item that is current, and whether its page is the one shown. */
  active: string | null
  onGo: (key: string) => void
}

/** Marks an item, or the closed group that holds it. */
export const Mark = ({ entries }: { entries: NavEntry[] }) =>
  entries.some((e) => e.key === 'desk') ? <DeskMark /> : null

/**
 * The desktop rail: every page under the name of its group. Nothing opens or closes, so each page
 * keeps its place and its size wherever you are.
 */
export function Rail({ groups, active, onGo }: Props) {
  const item = (e: NavEntry) => (
    <button
      key={e.key}
      type="button"
      className={`rail-btn${active === e.key ? ' on' : ''}`}
      aria-label={e.label}
      title={e.label}
      aria-current={active === e.key ? 'page' : undefined}
      onClick={() => onGo(e.key)}
    >
      {e.icon(18)}
      <span className="rail-name">{e.label}</span>
      <Mark entries={[e]} />
    </button>
  )
  return (
    <div className="rail-list">
      {groups.map((g, i) => {
        const alone = g.entries.length === 1
        // Pages without a group stand together.
        const line = i > 0 && !(alone && groups[i - 1]!.entries.length === 1)
        return (
          <Fragment key={g.id}>
            {line && <hr className="rail-line" />}
            {alone ? (
              // A page alone goes by the name of its group, if it has one.
              item({ key: g.entries[0]!.key, label: g.label, icon: g.icon })
            ) : (
              <div className="rail-group" role="group" aria-label={g.label}>
                <span className="rail-title" title={g.label} aria-hidden>
                  {g.label}
                </span>
                {g.entries.map(item)}
              </div>
            )}
          </Fragment>
        )
      })}
    </div>
  )
}
