import { useState } from 'react'
import { useIsMobile, useNow } from '../app'
import { routineActions } from '../data/routineActions'
import { store } from '../data/store'
import { useRoutines, type RoutineViewModel } from '../data/routineView'
import { checkInAction, dotsSummary } from '../lib/routineUi'
import { zoneDayKey } from '../lib/zone'
import { Button, Menu, showToast } from './controls'
import { Check, Plus } from './icons'
import { DayDot } from './RoutineDots'
import { AddRoutineDialog, RoutineDetailDialog, RoutinesListDialog } from './RoutineDialogs'

const FIRST = 5

/** Runs a routine action; a failure is said out loud instead of silently dropped. */
export async function runRoutine(fn: () => Promise<unknown>) {
  try {
    await fn()
  } catch (e) {
    showToast({ text: e instanceof Error ? e.message : String(e), tone: 'error' })
  }
}

/** The one check-in button: Done today (the real task), or Record check-in (history only). */
export function CheckInButton({ r }: { r: RoutineViewModel }) {
  const a = checkInAction(r)
  if (a.kind === 'none') return <span className="rt-act-gap" aria-hidden />
  const checked = a.kind === 'checked'
  return (
    <button
      type="button"
      className={`rt-act${checked ? ' on' : ''}`}
      aria-label={`${a.label}: ${r.name}`}
      title={a.label}
      disabled={checked}
      onClick={() =>
        void runRoutine(() =>
          a.kind === 'done'
            ? routineActions.doneToday(r.id)
            : routineActions.recordCheckIn(r.id, zoneDayKey(store.now())),
        )
      }
    >
      <Check size={18} aria-hidden />
    </button>
  )
}

export function RoutineRow({
  r,
  onOpen,
  onMenu,
}: {
  r: RoutineViewModel
  onOpen: () => void
  onMenu?: (at: { x: number; y: number }) => void
}) {
  const week = r.stats.week
  return (
    <li
      className={`rt-row${r.paused || r.archived ? ' idle' : ''}`}
      onContextMenu={
        onMenu
          ? (e) => {
              e.preventDefault()
              onMenu({ x: e.clientX, y: e.clientY })
            }
          : undefined
      }
    >
      <button type="button" className="rt-name" onClick={onOpen}>
        <span className="hm-name">{r.name}</span>
        <span className="hm-sub">
          {r.listPath.join(' / ')}
          {r.archived ? ' · Archived' : r.paused ? ' · Paused' : ''}
        </span>
      </button>
      <span className="rt-week" role="img" aria-label={dotsSummary(week.days)}>
        <span className="rt-dots">
          {week.days.map((d) => (
            <DayDot key={d.date} state={d.state} />
          ))}
        </span>
        <span className="rt-count">{week.label || '–'}</span>
      </span>
      <CheckInButton r={r} />
    </li>
  )
}

type Open = { kind: 'add' } | { kind: 'all' } | { kind: 'detail'; id: string }

/** The routine dialogs, one at a time: all of them, a new one, or one routine's details. */
export function RoutineDialogs({
  start = { kind: 'all' },
  onClose,
  onOpenTask,
}: {
  start?: Open
  onClose: () => void
  onOpenTask: (id: string) => void
}) {
  const [open, setOpen] = useState<Open>(start)
  const detail = (id: string) => setOpen({ kind: 'detail', id })
  if (open.kind === 'add') return <AddRoutineDialog onClose={onClose} onCreated={detail} />
  if (open.kind === 'all')
    return (
      <RoutinesListDialog
        onClose={onClose}
        onDetail={detail}
        onAdd={() => setOpen({ kind: 'add' })}
      />
    )
  return <RoutineDetailDialog id={open.id} onClose={onClose} onOpenTask={onOpenTask} />
}

/** Overview card: this week's progress per routine, one check-in tap, details behind the row. */
export function RoutinesCard({ onOpenTask }: { onOpenTask: (id: string) => void }) {
  const phone = useIsMobile()
  const tick = useNow(30_000)
  const routines = useRoutines({ tick })
  const [open, setOpen] = useState<Open | null>(null)
  const [menu, setMenu] = useState<{ r: RoutineViewModel; x: number; y: number } | null>(null)
  // A phone shows no empty card; its menu has Routines, where the first one is added.
  if (!routines || (phone && routines.length === 0)) return null
  const shown = routines.slice(0, FIRST)
  return (
    <section className="hm-card rt-card" aria-label="Routines">
      <header className="hm-head">
        <h2>Routines</h2>
        {!phone && (
          <Button icon={<Plus size={14} aria-hidden />} onClick={() => setOpen({ kind: 'add' })}>
            Add routine
          </Button>
        )}
      </header>
      {routines.length === 0 ? (
        <p className="hm-empty">
          No routines yet. Track a repeating task to see its week here, with one tap to check in.
        </p>
      ) : (
        <ul className="hm-list rt-list">
          {shown.map((r) => (
            <RoutineRow
              key={r.id}
              r={r}
              onOpen={() => setOpen({ kind: 'detail', id: r.id })}
              onMenu={(at) => setMenu({ r, ...at })}
            />
          ))}
        </ul>
      )}
      {routines.length > FIRST && (
        <button type="button" className="rt-all" onClick={() => setOpen({ kind: 'all' })}>
          View all routines
        </button>
      )}
      {menu && (
        <Menu
          label={menu.r.name}
          anchor={{ x: menu.x, y: menu.y }}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Details', onClick: () => setOpen({ kind: 'detail', id: menu.r.id }) },
            {
              label: 'Skip today',
              disabled: !menu.r.today.canSkip,
              onClick: () => void runRoutine(() => routineActions.skipToday(menu.r.id)),
            },
          ]}
        />
      )}
      {open && (
        <RoutineDialogs start={open} onClose={() => setOpen(null)} onOpenTask={onOpenTask} />
      )}
    </section>
  )
}
