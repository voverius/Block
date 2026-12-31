/** Lifts over time: the lifts that matter, one at a time, turning by themselves. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePersisted } from '../app'
import { addDays } from '../lib/food'
import { lastSets, liftSeries, liftTrend, shortDay, topLifts, TRENDS } from '../lib/history'
import { router } from '../lib/route'
import { zoneDayKey } from '../lib/zone'
import { Dialog, IconButton } from './controls'
import { useToday } from './foodData'
import { ChevronLeft, ChevronRight } from './icons'
import { Chart } from './Chart'
import { dayMonth, kg } from './progressText'
import { Dots } from './dots'
import type { SportsData } from './sportsData'

const month = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })

type Series = ReturnType<typeof seriesOf>

/** One point a workout, on its calendar day. */
function seriesOf(data: SportsData, id: string) {
  const { unit, points } = liftSeries(id, data.workouts, data.sets)
  return { unit, points: points.map((p) => ({ date: zoneDayKey(p.at), value: p.value })) }
}

const amount = (value: number, unit: Series['unit']) =>
  `${unit === 'kg' ? kg(value) : value} ${unit}`

const exerciseOf = (data: SportsData, id: string) => data.exercises.find((e) => e.id === id)

const nameOf = (data: SportsData, id: string) => exerciseOf(data, id)?.name ?? 'Exercise'

/** Where the lift is going, from everything logged, whatever range is shown. */
function useTrend(data: SportsData, id: string) {
  const today = useToday()
  const { unit, points } = seriesOf(data, id)
  const step = unit === 'kg' ? (exerciseOf(data, id)?.weight_step ?? null) : null
  return liftTrend(points, today, step)
}

/** The arrow by a lift's figure, so the trend is not told by colour alone. */
export function TrendMark({ data, id }: { data: SportsData; id: string }) {
  const trend = useTrend(data, id)
  const { arrow, word } = TRENDS[trend]
  return (
    <span className={`hi-trend trend-${trend}`} role="img" aria-label={word}>
      {arrow}
    </span>
  )
}

/** A lift over time: where it starts on the left, "Now" on the right, coloured by its trend. */
export function LiftLine({ data, id, since }: { data: SportsData; id: string; since?: string }) {
  const today = useToday()
  const trend = useTrend(data, id)
  const { unit, points: all } = seriesOf(data, id)
  const points = all.filter((p) => !since || p.date >= since)
  if (!all.length) return <p className="sp-label">No weights yet.</p>
  if (!points.length) return <p className="sp-label">Not done in this time.</p>
  const from = since ?? points[0]!.date
  const start = since || month(from) === month(today) ? dayMonth(from) : month(from)
  return (
    <Chart
      label={`${nameOf(data, id)}, ${amount(points.at(-1)!.value, unit)}`}
      from={from}
      to={today}
      lines={[{ className: `hi-lift trend-${trend}`, points, dot: 'end' }]}
      steps={[1, 2.5, 5, 10, 20, 50]}
      marks={[
        { date: from, label: start },
        { date: today, label: 'Now' },
      ]}
      maxHeight={220}
    />
  )
}

const RANGES = [
  { days: 30, text: '1 month' },
  { days: 91, text: '3 months' },
  { days: 365, text: '1 year' },
  { days: 0, text: 'All' },
]

/** The line with the choice of how far back it goes. */
export function LiftRanges({ data, id }: { data: SportsData; id: string }) {
  const today = useToday()
  const [days, setDays] = useState(91)
  return (
    <>
      <div className="seg-tabs pg-tabs" role="radiogroup" aria-label="Range">
        {RANGES.map((r) => (
          <button
            key={r.days}
            type="button"
            role="radio"
            aria-checked={r.days === days}
            className={`tbtn${r.days === days ? ' on' : ''}`}
            onClick={() => setDays(r.days)}
          >
            {r.text}
          </button>
        ))}
      </div>
      <LiftLine data={data} id={id} since={days ? addDays(today, -days) : undefined} />
    </>
  )
}

/** How long a lift stays, and how long one the owner picked. */
const TURN = 8_000
const HELD = 60_000

const media = () => window.matchMedia('(prefers-reduced-motion: reduce)')

/** True while the page should not move by itself: reduced motion, or a hidden tab. */
function useQuiet() {
  return useSyncExternalStore(
    (changed) => {
      const reduced = media()
      reduced.addEventListener('change', changed)
      document.addEventListener('visibilitychange', changed)
      return () => {
        reduced.removeEventListener('change', changed)
        document.removeEventListener('visibilitychange', changed)
      }
    },
    () => media().matches || document.hidden,
    () => true,
  )
}

/**
 * At most ten lifts, a slide each. It turns by itself unless someone is at it: pointer over,
 * keyboard focus, a finger on it, the large view open, or `still` from outside.
 */
export function LiftsCard({ data, still = false }: { data: SportsData; still?: boolean }) {
  const [picked, setPicked] = usePersisted('sports-lift', '')
  const [shown, setShown] = useState({ id: picked, held: false })
  const [over, setOver] = useState(false)
  const [focus, setFocus] = useState(false)
  const [finger, setFinger] = useState(false)
  const [large, setLarge] = useState(false)
  const quiet = useQuiet()
  const down = useRef<number | null>(null)
  const swiped = useRef(false)
  const ids = topLifts(data.exercises, data.workouts, data.sets, Date.now())
  const at = Math.max(0, ids.indexOf(shown.id))
  const after = ids[(at + 1) % ids.length]
  const running = ids.length > 1 && !(still || large || over || focus || finger || quiet)
  useEffect(() => {
    if (!running || !after) return
    const timer = setTimeout(() => setShown({ id: after, held: false }), shown.held ? HELD : TURN)
    return () => clearTimeout(timer)
  }, [running, after, shown])
  if (!ids.length) return null
  const id = ids[at]!
  const pick = (index: number) => {
    const next = ids[(index + ids.length) % ids.length]!
    setShown({ id: next, held: true })
    setPicked(next)
  }
  const name = nameOf(data, id)
  const { unit, points } = seriesOf(data, id)
  const last = points.at(-1)!
  return (
    <section
      className="sp-card hi-lifts"
      onPointerEnter={(e) => e.pointerType === 'mouse' && setOver(true)}
      onPointerLeave={() => setOver(false)}
      onPointerDown={(e) => e.pointerType !== 'mouse' && setFinger(true)}
      onPointerUp={() => setFinger(false)}
      onPointerCancel={() => setFinger(false)}
      onFocus={(e) => setFocus(e.target.matches(':focus-visible'))}
      onBlur={() => setFocus(false)}
    >
      <div className="sp-head">
        <div className="sp-title">
          <span className="sp-label">Lifts</span>
          <strong>{name}</strong>
        </div>
        <strong>
          {amount(last.value, unit)} <TrendMark data={data} id={id} />
        </strong>
      </div>
      <button
        type="button"
        key={id}
        className="hi-slide"
        aria-label={`Open ${name}`}
        onPointerDown={(e) => {
          down.current = e.clientX
          swiped.current = false
        }}
        onPointerCancel={() => (down.current = null)}
        onPointerUp={(e) => {
          const moved = down.current === null ? 0 : e.clientX - down.current
          down.current = null
          swiped.current = Math.abs(moved) > 40
          if (swiped.current) pick(at + (moved < 0 ? 1 : -1))
        }}
        onClick={() => {
          if (!swiped.current) setLarge(true)
          swiped.current = false
        }}
      >
        <LiftLine data={data} id={id} />
      </button>
      {ids.length > 1 && (
        <div className="hi-turn">
          <IconButton label="Previous lift" icon={<ChevronLeft />} onClick={() => pick(at - 1)} />
          <Dots count={ids.length} at={at} onPick={pick} name="Lift" />
          <IconButton label="Next lift" icon={<ChevronRight />} onClick={() => pick(at + 1)} />
        </div>
      )}
      {large && <LiftDialog data={data} id={id} onClose={() => setLarge(false)} />}
    </section>
  )
}

function LiftDialog({ data, id, onClose }: { data: SportsData; id: string; onClose: () => void }) {
  return (
    <Dialog title={nameOf(data, id)} onClose={onClose} closeX className="wc-dialog">
      <LiftRanges data={data} id={id} />
      <dl className="wc-list">
        {lastSets(id, data.workouts, data.sets, 5).map((l) => (
          <div key={l.at}>
            <dt>{shortDay(l.at)}</dt>
            <dd>{l.sets.join(' · ')}</dd>
          </div>
        ))}
      </dl>
      <button
        type="button"
        className="wc-more"
        onClick={() => {
          onClose()
          router.goFromPopup({ dest: 'sports', sportsPage: 'exercise', exerciseId: id })
        }}
      >
        Open exercise
        <ChevronRight size={16} />
      </button>
    </Dialog>
  )
}
