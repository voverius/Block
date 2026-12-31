import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../data/db'
import { tracking } from '../data/tracking'
import { TrackTimePanel } from './TrackTimePanel'
import { Button, Popover, showToast } from './controls'
import { syncClickUp, useNow, usePendingFor, useSyncStatus } from '../app'
import { formatClock } from '../lib/format'
import { timerColor } from '../lib/timer'
import { syncAlert } from '../lib/syncAlert'
import { CloudAlert, CloudOff, LogIn, Play, RefreshCw, Square, Timer } from './icons'

/** Opens the timer popover (desktop) or page (phone, see App) from anywhere. */
export const openTrackTime = () => window.dispatchEvent(new Event('block:track-time'))

/** The running entry with its task and the colour of the task's list (or space). */
function useRunning() {
  return useLiveQuery(
    async () => {
      const entry = (await db.time_entries.toArray()).find(
        (x) => x.end_at === null && x.deleted_at === null,
      )
      if (!entry) return null
      const item = entry.item_id ? await db.items.get(entry.item_id) : undefined
      const color = item ? timerColor(await db.containers.toArray(), item.container_id) : null
      return { entry, item, color }
    },
    [],
    null,
  )
}

const useFailure = () => useSyncExternalStore(tracking.failure.subscribe, tracking.failure.get)

/** The popover's open flag, set by the control or by `openTrackTime`. */
function useOpen() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const on = () => setOpen(true)
    window.addEventListener('block:track-time', on)
    return () => window.removeEventListener('block:track-time', on)
  }, [])
  return [open, setOpen] as const
}

/** The tab title shows the elapsed time while a timer runs. */
function useTimerTitle(name: string | null, elapsed: string | null) {
  useEffect(() => {
    document.title = elapsed ? `${elapsed} ${name ?? 'Timer'}` : 'Block'
    return () => {
      document.title = 'Block'
    }
  }, [name, elapsed])
}

/** A small labelled state, shown only when there is something to act on. Opens Sync settings. */
export function SyncIndicator({ onClick }: { onClick?: () => void }) {
  const s = useSyncStatus()
  const alert = syncAlert({ ...s, pendingFor: usePendingFor(s.pending) })
  if (!alert) return null
  const Icon =
    s.state === 'signed-out' || s.state === 'gated'
      ? LogIn
      : s.state === 'offline'
        ? CloudOff
        : alert.kind === 'bad'
          ? CloudAlert
          : RefreshCw
  return (
    <button
      className={`sync ${alert.kind}`}
      title={s.error ? `${alert.text}: ${s.error}` : alert.text}
      aria-label={`${alert.text}. Open sync settings`}
      onClick={onClick}
    >
      <Icon size={16} />
      <span className="sync-text">{alert.text}</span>
    </button>
  )
}

/** Header timer control (desktop), left of search on every page. */
export function TimerControl({ onOpen }: { onOpen: (id: string) => void }) {
  const run = useRunning()
  const now = useNow(1000, run !== null)
  const failure = useFailure()
  const [open, setOpen] = useOpen()
  const anchor = useRef<HTMLSpanElement>(null)
  const elapsed = run ? formatClock(now - run.entry.start_at) : null
  const name = run ? (run.item?.name ?? 'No task') : null
  useTimerTitle(run?.item?.name ?? null, elapsed)
  const toggle = () => setOpen(!open)
  const clockId = useId()
  return (
    <span
      ref={anchor}
      className={`tm-ctl${run ? ' running' : ''}${failure ? ' error' : ''}`}
      title={failure ? `Timer failed: ${failure.reason}` : undefined}
    >
      {run ? (
        <>
          <button
            type="button"
            className="tm-btn-stop"
            aria-label="Stop timer"
            title="Stop timer"
            onClick={() => void tracking.stopTimer()}
          >
            <Square size={12} fill="currentColor" />
          </button>
          <button
            type="button"
            className="tm-btn-body"
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-label={`Timer running on ${name}. Open timer`}
            aria-describedby={clockId}
            onClick={toggle}
          >
            <span className="tm-btn-name">{name}</span>
            {/* The ticking time is read on request (description), never announced live. */}
            <span className="tm-btn-clock" id={clockId}>
              {elapsed}
            </span>
          </button>
        </>
      ) : (
        <Button
          variant="primary"
          className="tm-btn"
          icon={<Play size={12} fill="currentColor" />}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={toggle}
        >
          Track time
        </Button>
      )}
      {open && (
        <Popover label="Timer" anchor={anchor} onClose={() => setOpen(false)} className="tm-pop">
          <KeyFence>
            <TrackTimePanel onClose={() => setOpen(false)} onOpen={onOpen} />
          </KeyFence>
        </Popover>
      )}
    </span>
  )
}

/** Temporary: brings in the latest from ClickUp (header, right of Track time). */
export function ClickUpSync() {
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      showToast({ text: await syncClickUp() })
    } catch (e) {
      showToast({ text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button
      variant="secondary"
      className={`cu-sync${busy ? ' busy' : ''}`}
      icon={<RefreshCw size={14} />}
      disabled={busy}
      aria-label="Sync from ClickUp"
      onClick={() => void run()}
    >
      {busy ? 'Syncing' : 'Sync'}
    </Button>
  )
}

/** Phones: the running time in the title, wherever the timer is in the navigation. */
export function TimerTitle() {
  const run = useRunning()
  const now = useNow(1000, run !== null)
  useTimerTitle(run?.item?.name ?? null, run ? formatClock(now - run.entry.start_at) : null)
  return null
}

/** On a place in the navigation that holds the timer, while it runs. */
export const RunningDot = () => (useRunning() ? <span className="bn-dot" aria-hidden /> : null)

/** Phone bottom-bar Timer item: opens the Track time page; accent icon and dot while running. */
export function TimerBarItem({ on, onClick }: { on: boolean; onClick: () => void }) {
  const run = useRunning()
  const failure = useFailure()
  return (
    <div className={`bn-timer${run ? ' running' : ''}${failure ? ' error' : ''}`}>
      <button
        type="button"
        className={`bn-btn${on ? ' on' : ''}`}
        aria-current={on ? 'page' : undefined}
        aria-label={run ? 'Timer, running' : 'Timer'}
        onClick={onClick}
      >
        <span className="bn-ico">
          <Timer size={20} />
          {run && <span className="bn-dot" aria-hidden />}
        </span>
        <span>Timer</span>
      </button>
    </div>
  )
}

/** Keys that still work while the timer is open: closing, moving focus and choosing. */
const PASS = new Set([
  'Escape',
  'Tab',
  'Enter',
  ' ',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
])

/**
 * While the timer popover is open, the app's single-key shortcuts (e.g. T for a new
 * task) never fire behind it: a key that is not typed into the timer itself, nor a key that
 * closes or moves through it, stops here. Escape still reaches the layer stack.
 */
function KeyFence({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const stop = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || PASS.has(e.key)) return
      const t = e.target as Node | null
      // Typing inside the timer, or inside a picker it opened (a later layer), is its own.
      if (
        t &&
        (ref.current?.contains(t) ||
          (t as Element).closest?.('.ui-layer, [role=dialog], [role=listbox]'))
      )
        return
      e.stopPropagation()
    }
    window.addEventListener('keydown', stop, true)
    return () => window.removeEventListener('keydown', stop, true)
  }, [])
  return <div ref={ref}>{children}</div>
}
