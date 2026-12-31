/** Pieces the food screens share: rings, the week line, macro figures and steppers. */
import { useRef, useState, type ReactNode } from 'react'
import { fmt, fmtPortions, ringState, weekPoints, approx } from '../lib/food'
import { gridOf } from '../lib/chart'
import { sportWhy, type caloriesWhy, type SportPart } from '../lib/dayRing'
import type { Figures, FiguresBasis } from '../lib/types'
import { IconButton } from './controls'
import { useWidth } from './room'
import { Dumbbell, Minus, Plus } from './icons'
import { Heart } from 'lucide-react'
import { Why } from './Why'

/**
 * The shares of up to two turns of a ring: 130 of 100 is a full one and three tenths. There is a
 * second turn only when the figures differ as they are shown, rounded.
 */
export function laps(value: number, target: number) {
  if (!(target > 0)) return []
  const past = Math.round(value) > Math.round(target)
  return (past ? [0, 1] : [0])
    .map((i) => Math.min(1, Math.max(0, value / target - i)))
    .filter((share) => share > 0)
}

/** The target's ring outside, and inside it a thinner one for what goes past. */
const OUTER = { r: 47, width: 6 }
const INNER = { r: 39.5, width: 4 }
/** The second turn is never a sliver: a few grams past still show. */
const LEAST = 0.035
const YELLOW = 'var(--block-yellow)'
/** The second turn, over a limit. */
const RED = '#ff4d61'

/** The first turn stays whole; what goes past runs inside it, full from twice the target on. */
function Ring({
  value,
  target,
  over,
  reached = false,
}: {
  value: number
  target: number
  over: boolean
  /** Just past a limit still counts as reached: nothing runs inside. */
  reached?: boolean
}) {
  const circle = ({ r, width }: typeof OUTER) => ({
    cx: 50,
    cy: 50,
    r,
    fill: 'none',
    strokeWidth: width,
    transform: 'rotate(-90 50 50)',
  })
  return (
    <svg viewBox="0 0 100 100" aria-hidden>
      {/* See-through, so it also shows on the button's highlight. */}
      <circle {...circle(OUTER)} stroke="rgb(255 255 255 / 0.1)" />
      {laps(value, target)
        .slice(0, reached ? 1 : 2)
        .map((share, i) => {
          const ring = i ? INNER : OUTER
          const around = 2 * Math.PI * ring.r
          const arc = (i ? Math.max(LEAST, share) : share) * around
          return (
            <circle
              key={i}
              {...circle(ring)}
              className={`fd-lap-${i + 1}`}
              stroke={i && over ? RED : YELLOW}
              strokeDasharray={`${arc} ${around}`}
            />
          )
        })}
    </svg>
  )
}

/** What is left of the day's budget, or how far past it; asked, it says why. */
export function CalorieRing({
  total,
  target,
  why,
}: {
  total: number
  target: number | null
  why?: ReturnType<typeof caloriesWhy>
}) {
  const s = target === null ? { number: total, word: 'eaten' } : ringState(total, target)
  const inside = (
    <>
      <div className="fd-ring">
        <Ring value={total} target={target ?? 0} over={s.word === 'over'} />
        <div>
          <strong>{fmt(s.number)}</strong>
          <small>{s.word}</small>
        </div>
      </div>
      <span>Calories</span>
      {target !== null && <small>of {fmt(target)}</small>}
    </>
  )
  return (
    <div className={s.word === 'over' ? 'fd-macro fd-big fd-over' : 'fd-macro fd-big'}>
      {why ? (
        <Why
          title="Calories"
          {...why}
          className="fd-why"
          label={`Calories, ${fmt(s.number)} ${s.word}: why`}
        >
          {inside}
        </Why>
      ) : (
        inside
      )}
    </div>
  )
}

/** What sport added to the budget, as a button that says which workouts made it. */
export function SportButton({ sport, parts }: { sport: number; parts: SportPart[] }) {
  const why = sportWhy(parts)
  if (sport <= 0 || !why) return null
  const burnt = (kind: SportPart['kind']) =>
    parts.filter((p) => p.kind === kind).reduce((n, p) => n + p.kcal, 0)
  const kinds = (['weights', 'cardio'] as const).filter((k) => burnt(k) > 0)
  const main = burnt('weights') >= burnt('cardio') ? 'weights' : 'cardio'
  return (
    <Why title="Sport" {...why} className="fd-sport" label={`${fmt(sport)} kcal from sport: why`}>
      {kinds.map((kind) => (
        <span key={kind} className={`fd-tile fd-tile-${kind}`} aria-hidden>
          {kind === 'weights' ? <Dumbbell size={18} /> : <Heart size={18} />}
        </span>
      ))}
      <strong className={`fd-by-${main}`}>+{fmt(sport)} kcal</strong>
      <span>from sport</span>
    </Why>
  )
}

export function MacroRing({
  label,
  value,
  target,
  limit = false,
  protein = false,
  past = false,
  unknown = false,
}: {
  label: string
  value: number
  /** Null when the phase leaves it open. */
  target: number | null
  /** A target to stay under; passing any other one is good. */
  limit?: boolean
  /** More than the target is fine and counted as extra; a past day can fall short. */
  protein?: boolean
  past?: boolean
  /** Some calories came without this figure. */
  unknown?: boolean
}) {
  const diff = target === null ? 0 : Math.round(value) - Math.round(target)
  // Up to 5% past a limit still counts as reached.
  const over = limit && target !== null && value > target * 1.05
  const extra = protein && diff > 0
  const short = protein && past && !unknown && value > 0 && target !== null && value < target * 0.9
  const open = target === null ? (limit ? 'no limit' : '') : `of ${fmt(target)} g`
  return (
    <div className={over ? 'fd-macro fd-over' : 'fd-macro'}>
      <div className="fd-ring">
        <Ring value={value} target={target ?? 0} over={over} reached={limit && !over} />
        <div>
          <strong>{fmt(value)} g</strong>
        </div>
      </div>
      <span>{label}</span>
      {open && <small className="fd-line">{open}</small>}
      {unknown && <small className="fd-line">part unknown</small>}
      {over && <small className="fd-bad">{fmt(diff)} g over</small>}
      {extra && <small>{fmt(diff)} g extra</small>}
      {short && <small className="fd-bad">{fmt(-diff)} g short</small>}
    </div>
  )
}

/** Room right of the week for the target line's name. */
const GUTTER = 52

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
/** Room for the kcal scale: its widest figure, and never less than a four-figure one needs. */
export const axisRoom = (top: number) => Math.max(40, fmt(top).length * 8 + 8)

export function WeekLine({
  points,
  shown,
  onDay,
  maxHeight = 160,
}: {
  points: ReturnType<typeof weekPoints>
  shown: string
  onDay: (date: string) => void
  maxHeight?: number
}) {
  const box = useRef<HTMLDivElement>(null)
  const width = useWidth(box, 350)
  const height = Math.round(Math.min(Math.max(130, (width * 120) / 350), maxHeight))
  const high = Math.max(0, ...points.map((p) => Math.max(p.total ?? 0, p.target ?? 0)))
  // A week with nothing to draw still starts at zero.
  const { top, ticks } = gridOf([0, high || 2000], [500, 1000, 2000, 5000])
  const AXIS = axisRoom(top)
  // On a phone the seven days take the gutter too: each needs 44px under a thumb.
  const gutter = (width - AXIS - GUTTER) / 7 >= 44 ? GUTTER : 0
  const day = (width - AXIS - gutter) / 7
  const x = (i: number) => AXIS + (i + 0.5) * day
  const y = (v: number) => height - 8 - (v / top) * (height - 16)
  // A gap in the logging breaks the line. Today is still open, so the way to it is dotted.
  const last = points.length - 1
  const path = points
    .slice(0, last)
    .map((p, i) =>
      p.total === null
        ? ''
        : `${i > 0 && points[i - 1]!.total !== null ? 'L' : 'M'}${x(i)} ${y(p.total)}`,
    )
    .join(' ')
  const before = points[last - 1]!.total
  const now = points[last]!.total
  const target = points
    .map((p, i) =>
      p.target === null
        ? ''
        : `${i > 0 && points[i - 1]!.target !== null ? 'L' : 'M'}${x(i)} ${y(p.target)}`,
    )
    .join(' ')
  const aim = points.at(-1)!.target
  return (
    <div className="fd-week" ref={box}>
      {/* without the gutter the name would lie on today's column, so it stands above the chart */}
      {aim !== null && !gutter && (
        <p className="fd-key">
          <i />
          Target
        </p>
      )}
      <svg viewBox={`0 0 ${width} ${height}`} aria-hidden>
        {points.map((p, i) => (
          <rect
            key={p.date}
            x={AXIS + i * day}
            y="0"
            width={day}
            height={height}
            rx="8"
            className={p.date === shown ? 'fd-hit on' : 'fd-hit'}
            onClick={() => onDay(p.date)}
          />
        ))}
        {ticks.map((t) => (
          <g key={t} className="fd-scale">
            <path d={`M${AXIS} ${y(t)} H${width}`} />
            <text x={AXIS - 6} y={y(t) + 4} textAnchor="end">
              {fmt(t)}
            </text>
          </g>
        ))}
        <path d={target} className="fd-target" />
        {aim !== null && gutter > 0 && (
          <text x={width - 2} y={y(aim) + 4} textAnchor="end" className="fd-aim">
            Target
          </text>
        )}
        <path d={path} className="fd-line" />
        {before !== null && now !== null && (
          <path
            d={`M${x(last - 1)} ${y(before)} L${x(last)} ${y(now)}`}
            className="fd-line fd-part"
          />
        )}
        {points.map((p, i) =>
          p.total === null ? null : (
            <circle
              key={p.date}
              cx={x(i)}
              cy={y(p.total)}
              r="4"
              className={i === points.length - 1 ? 'fd-dot today' : 'fd-dot'}
            />
          ),
        )}
      </svg>
      <div className="fd-days" style={{ paddingLeft: AXIS, paddingRight: gutter }}>
        {points.map((p) => (
          <button
            key={p.date}
            aria-label={`${p.date}${p.total === null ? '' : `, ${fmt(p.total)} kcal`}`}
            aria-current={p.date === shown ? 'date' : undefined}
            onClick={() => onDay(p.date)}
          >
            {WEEKDAYS[new Date(`${p.date}T00:00:00Z`).getUTCDay()]}
          </button>
        ))}
      </div>
    </div>
  )
}

export function Macros({ figures }: { figures: Figures }) {
  return (
    <div className="fd-macros">
      {(['protein', 'carbs', 'fat'] as const).map((k) => (
        <div key={k}>
          <strong>{figures[k] === null ? '—' : `${fmt(figures[k])} g`}</strong>
          <span className="sp-label">{k[0]!.toUpperCase() + k.slice(1)}</span>
        </div>
      ))}
    </div>
  )
}

/** A count of portions with its steps; a smaller amount stays as it is. */
export function Portions({
  value,
  onChange,
  label = 'Portions',
  step = 0.5,
}: {
  value: number
  onChange: (v: number) => void
  label?: string
  step?: number
}) {
  return (
    <div className="fd-portions">
      <span>{label}</span>
      <button
        type="button"
        aria-label="Fewer portions"
        disabled={value <= step}
        onClick={() => onChange(Math.max(step, value - step))}
      >
        <Minus size={18} />
      </button>
      <strong>{fmtPortions(value)}</strong>
      <button type="button" aria-label="More portions" onClick={() => onChange(value + step)}>
        <Plus size={18} />
      </button>
    </div>
  )
}

/** One portion at a glance; a figure nobody knows is left out. */
export const eachLine = (
  f: Pick<Figures, 'kcal' | 'protein'> & { figures_basis?: FiguresBasis; estimated?: unknown },
) => {
  const guess = f.estimated || f.figures_basis === 'estimated'
  return [
    f.kcal === null ? '' : `${approx(f.kcal, guess)} kcal`,
    f.protein === null ? '' : `${approx(f.protein, guess)} g protein`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** A thing with its button: a tap on the row opens it, the button does the common thing. */
export function FoodRow({
  title,
  sub,
  dots,
  value,
  onOpen,
  action,
  icon,
}: {
  icon?: ReactNode
  title: string
  sub?: string
  dots?: ReactNode
  value?: string
  onOpen?: () => void
  action?: { label: string; icon: ReactNode; run: () => void; disabled?: boolean }
}) {
  const inside = (
    <>
      {icon}
      <span>
        <strong>{title}</strong>
        {sub && <small>{sub}</small>}
        {dots}
      </span>
      {value && <b>{value}</b>}
    </>
  )
  return (
    <div className="fd-row">
      {onOpen ? (
        <button type="button" className="fd-open-row" onClick={onOpen}>
          {inside}
        </button>
      ) : (
        <div className="fd-open-row">{inside}</div>
      )}
      {action && (
        <IconButton
          className="fd-plus"
          label={action.label}
          icon={action.icon}
          disabled={action.disabled}
          onClick={action.run}
        />
      )}
    </div>
  )
}

/** A number typed by the owner; a comma is a decimal point. Empty or wrong is null. */
export function numberOf(text: string): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(n) && n >= 0 ? n : null
}

export function NumberInput({
  label,
  value,
  onChange,
  invalid,
  autoFocus,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  invalid?: boolean
  autoFocus?: boolean
}) {
  return (
    <label className="fd-input">
      <span className="sp-label">{label}</span>
      <input
        inputMode="decimal"
        autoFocus={autoFocus}
        value={value}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}

export function TextInput({
  label,
  value,
  onChange,
  invalid,
  type = 'text',
}: {
  label: string
  value: string
  onChange: (v: string) => void
  invalid?: boolean
  type?: 'text' | 'url' | 'search'
}) {
  return (
    <label className="fd-input">
      <span className="sp-label">{label}</span>
      <input
        type={type}
        value={value}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}

export function OpenRecipe({ url }: { url: string | null | undefined }) {
  if (!url || !/^https?:/i.test(url)) return null
  return (
    <a className="btn secondary sp-wide fd-open" href={url} target="_blank" rel="noreferrer">
      Open recipe
    </a>
  )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`sp-card ${className}`.trim()}>{children}</section>
}

/** A form value that follows its source until the owner types. */
export function useDraft(source: string): [string, (v: string) => void] {
  const [typed, setTyped] = useState<string | null>(null)
  return [typed ?? source, setTyped]
}
