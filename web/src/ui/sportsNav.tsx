/** What the Sports pages share: the header, the ways in and out, and Start. */
import { useRef } from 'react'
import { router, type Route } from '../lib/route'
import { sports, type Choice } from '../data/sports'
import { IconButton } from './controls'
import { ChevronLeft, Dumbbell, House, Utensils } from './icons'

export const openWorkout = (workoutId: string, replace = false) =>
  router.go({ dest: 'sports', sportsPage: 'log', workoutId }, replace)

export const toSports = () => router.go({ dest: 'sports' }, true)

/** The back arrow of a page one step from the Sports home. */
export const backToSports = () => router.back(toSports)

/** Start, once however often it is tapped. */
export function useStart() {
  const busy = useRef(false)
  return async (choice: Choice) => {
    if (busy.current) return
    busy.current = true
    try {
      openWorkout(await sports.start(choice))
    } finally {
      busy.current = false
    }
  }
}

export type SportsTab =
  'overview' | 'food' | 'workouts' | 'exercises' | 'history' | 'meals' | 'diet'

type To = Partial<Route> & Pick<Route, 'dest'>
type Part = [SportsTab, string, To]

/** The three groups of the bar; an open one shows its parts, and going to it opens the first. */
const GROUPS: { label: string; icon: typeof House; to: To; parts: Part[] }[] = [
  { label: 'Overview', icon: House, to: { dest: 'sports' }, parts: [] },
  {
    label: 'Food',
    icon: Utensils,
    to: { dest: 'food' },
    parts: [
      ['food', 'Today', { dest: 'food' }],
      ['meals', 'Meals', { dest: 'food', foodPage: 'dishes' }],
      ['diet', 'Diet', { dest: 'food', foodPage: 'plan' }],
    ],
  },
  {
    label: 'Workouts',
    icon: Dumbbell,
    to: { dest: 'sports', sportsPage: 'workouts' },
    parts: [
      ['workouts', 'Plan', { dest: 'sports', sportsPage: 'workouts' }],
      ['exercises', 'Exercises', { dest: 'sports', sportsPage: 'exercises' }],
      ['history', 'History', { dest: 'sports', sportsPage: 'history' }],
    ],
  },
]

/**
 * The one bar of the sports and food pages, first child of the page's `.sp` root. A page one
 * step deeper marks its parent.
 */
export function SportsTabs({ current }: { current: SportsTab }) {
  return (
    <nav className="sp-tabs" aria-label="Sports and food">
      <div className="sp-groups">
        {GROUPS.map(({ label, icon: Icon, to, parts }) => {
          const open = parts.some(([tab]) => tab === current)
          const here = current === 'overview' && parts.length === 0
          return (
            <div
              key={label}
              className={`sp-group sp-g-${label.toLowerCase()}${open ? ' open' : ''}`}
            >
              <button
                type="button"
                className="sp-top"
                aria-current={here ? 'page' : open ? 'true' : undefined}
                onClick={() => router.go(to)}
              >
                <Icon size={18} aria-hidden />
                {label}
              </button>
              {open && (
                <div className="sp-parts">
                  {parts.map(([tab, name, route]) => (
                    <button
                      key={tab}
                      type="button"
                      aria-current={tab === current ? 'page' : undefined}
                      onClick={() => router.go(route)}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </nav>
  )
}

/** The header of a full-screen page: back, the name, and a small thing on the right. */
export function SportsBar({
  title,
  onBack,
  right,
}: {
  title: string
  onBack?: () => void
  right?: React.ReactNode
}) {
  return (
    <header className="sp-bar">
      {onBack && <IconButton label="Back" icon={<ChevronLeft size={22} />} onClick={onBack} />}
      <h1>{title}</h1>
      {right}
    </header>
  )
}
