/**
 * Body weight, on the Sports home and on Food: the last month of weigh-ins with the weight to
 * expect from what was burnt and eaten, and the longer views behind a click.
 */
import { useRef, useState } from 'react'
import { foodPlan } from '../data/foodPlan'
import { saveSettings } from '../data/settings'
import { weighIns } from '../data/weighIns'
import { dayTargets, forecastFor, maintenanceOn } from '../lib/dayTargets'
import { addDays, fmt } from '../lib/food'
import { maintainState, startFor, wrongWay, type Goal } from '../lib/goal'
import {
  cardLine,
  expectedSince,
  drawnDate,
  fromLast,
  leadIn,
  monthTicks,
  outlook,
  type WeighIn,
} from '../lib/progress'
import { LIMITS } from '../lib/targets'
import { isOld, weights } from '../lib/weights'
import { Button, DateInput, Dialog, Field } from './controls'
import { useDietData } from './dietData'
import { holdingLine } from './diet/text'
import './diet/diet.css'
import { Pencil } from './icons'
import { Chart } from './Chart'
import { dayMonth, dayMonthYear, kg } from './progressText'

const MONTH = 30
const QUARTER = 91
const YEAR = 365
/** A goal date further off than this is a typing slip. */
const FURTHEST = 5 * YEAR
/** With no goal, how far Prediction looks. */
const NO_GOAL_DAYS = 28
const STEPS = [0.5, 1, 2, 5, 10, 20, 50]

type Range = 'month' | 'quarter' | 'year' | 'goal'
type Weights = ReturnType<typeof useWeights>

/** How far back a range shows; Prediction looks back as far as 3 months. */
const BACK: Record<Range, number> = { month: MONTH, quarter: QUARTER, year: YEAR, goal: QUARTER }

/** The first day a range shows. */
const fromOf = (range: Range, today: string) => addDays(today, -BACK[range])

/** Month initials, thinned where there are too many to read. */
function monthMarks(from: string, to: string) {
  const ticks = monthTicks(from, to)
  const every = Math.max(1, Math.ceil(ticks.length / 16))
  return ticks.filter((_, i) => i % every === 0)
}

function useWeights() {
  const { ready, data, goal, today } = useDietData()
  const scale = weights(data.watch, data.weighIns).filter((w) => w.date <= today)
  const expected = (from: string) => expectedSince({ ...data, scale, from, today })
  const keep = goal?.mode === 'maintain' ? goal : null
  const until = goal
    ? drawnDate(keep ? today : (goal.by ?? today), today)
    : addDays(today, NO_GOAL_DAYS)
  const line = () => forecastFor(data, today, until, keep)
  // a goal only days off still gets the full four weeks that fromLast blends over
  const ahead = addDays(today, NO_GOAL_DAYS)
  const near = () => forecastFor(data, today, until > ahead ? until : ahead, keep)
  const holding =
    goal?.mode === 'maintain'
      ? maintainState(goal, scale, today, maintenanceOn(data, today)?.kcal ?? null)
      : null
  return {
    ready,
    data,
    typed: data.weighIns,
    today,
    goal,
    holding,
    until,
    scale,
    expected,
    line,
    near,
  }
}

const asLine = (path: WeighIn[]) => path.map((w) => ({ date: w.date, value: w.kg }))

const signed = (n: number) => (kg(Math.abs(n)) === '0.0' ? '' : n < 0 ? '−' : '+') + kg(Math.abs(n))

/** The window of one range: the scale, Expected, and whatever lies ahead. */
function WeightChart({
  data,
  range,
  coming = [],
  maxHeight,
  fill,
}: {
  data: Weights
  range: Range
  fill?: boolean
  /** The dotted line ahead, from the last weigh-in on. */
  coming?: WeighIn[]
  maxHeight: number
}) {
  const { today, scale, goal } = data
  const keep = goal?.mode === 'maintain' ? goal : null
  const from = fromOf(range, today)
  const to = coming.at(-1)?.date ?? today
  const marks =
    range === 'goal' || range === 'year'
      ? monthMarks(from, to)
      : range === 'quarter'
        ? monthTicks(from, to).map((m) => ({ ...m, label: dayMonth(m.date) }))
        : coming.length
          ? [
              { date: from, label: dayMonth(from) },
              { date: today, label: 'Today' },
              { date: to, label: dayMonth(to) },
            ]
          : [
              { date: from, label: dayMonth(from) },
              { date: addDays(from, MONTH / 2), label: dayMonth(addDays(from, MONTH / 2)) },
              { date: today, label: 'Today' },
            ]
  return (
    <Chart
      label={`Weight since ${dayMonth(from)}`}
      from={from}
      to={to}
      steps={STEPS}
      // a month moves little, so it may take finer steps
      intervals={range === 'month' ? 4 : undefined}
      goal={range === 'goal' && !keep ? goal?.kg : undefined}
      band={keep ? [keep.kg - keep.band, keep.kg + keep.band] : undefined}
      maxHeight={maxHeight}
      fill={fill}
      marks={marks}
      lines={[
        { className: 'wc-expected', points: asLine(data.expected(from)) },
        { className: 'wc-coming', points: asLine(coming) },
        { className: 'wc-scale wc-lead', points: asLine(leadIn(scale, from)) },
        {
          className: 'wc-scale',
          points: asLine(scale.filter((w) => w.date >= from)),
          dot: 'all',
        },
      ]}
    />
  )
}

function Legend({ by }: { by?: string }) {
  return (
    <p className="wc-legend">
      <span>
        <i className="wc-scale" />
        Scale
      </span>
      <span>
        <i className="wc-expected" />
        Expected
      </span>
      {by && (
        <span className="wc-by">
          <i className="wc-coming" />
          {by}
        </span>
      )}
    </p>
  )
}

/** The last weight, what the month did to it and where it should be. */
function Head({ data }: { data: Weights }) {
  const from = addDays(data.today, -MONTH)
  const last = data.scale.at(-1)!
  const path = data.expected(from)
  // The month is measured from the same weigh-in Expected leaves from, unless that is an old one.
  const start =
    data.scale.filter((w) => w.date <= from && !isOld(w.date, from)).at(-1) ??
    data.scale.find((w) => w.date > from)
  return (
    <div className="wc-head">
      <p>
        <strong>{kg(last.kg)} kg</strong>
        {start && start.date < last.date && <span>{signed(last.kg - start.kg)} kg this month</span>}
        {data.holding && (
          <span className={data.holding.state === 'holding' ? 'dt-holding' : undefined}>
            {holdingLine(data.holding)}
          </span>
        )}
      </p>
      {path.length > 0 && <span className="wc-should">Expected {kg(path.at(-1)!.kg)} kg</span>}
    </div>
  )
}

export function WeightCard({ ahead, fill }: { ahead?: boolean; fill?: boolean }) {
  const data = useWeights()
  const [open, setOpen] = useState(false)
  const has = data.scale.length > 0
  const last = data.scale.at(-1)
  const old = !!last && isOld(last.date, data.today)
  const near = ahead && data.ready && has && !old ? data.near() : null
  const coming = near ? cardLine(near.path, last) : []
  const end = coming.at(-1)
  return (
    <section className="sp-card wc">
      {!data.ready ? (
        <div className="wc-wait" />
      ) : (
        <>
          {old ? (
            <>
              <div className="wc-head">
                <p>
                  <strong>{kg(last.kg)} kg</strong>
                  <span>Weighed {dayMonthYear(last.date)}</span>
                </p>
              </div>
              <p className="sp-label">Add today’s weight to see where it goes</p>
            </>
          ) : has ? (
            <>
              <Head data={data} />
              <WeightChart data={data} range="month" coming={coming} fill={fill} maxHeight={190} />
              <Legend
                by={
                  near && end
                    ? atLine(near.eaten, data.goal?.mode !== 'maintain', end.kg, dayMonth(end.date))
                    : undefined
                }
              />
            </>
          ) : (
            <>
              <h2>Weight</h2>
              <p className="sp-label">No weigh-ins yet</p>
            </>
          )}
          <button
            type="button"
            className="wc-open"
            aria-label={has ? 'Weight details' : 'Add weight'}
            onClick={() => setOpen(true)}
          />
        </>
      )}
      {open && <WeightDialog data={data} onClose={() => setOpen(false)} />}
    </section>
  )
}

/** A day, with its year when it is that far off. */
const dayFrom = (date: string, today: string) =>
  date < addDays(today, YEAR) ? dayMonth(date) : dayMonthYear(date)

/** What is eaten as now, in tens: the same number wherever it is named. */
const tens = (kcal: number) => Math.round(kcal / 10) * 10

/** The weight to expect, always with the calories it is for. */
export const atLine = (kcal: number, asNow: boolean, weight: number, day: string) =>
  `At ${fmt(asNow ? tens(kcal) : kcal)} kcal${asNow ? ' as now' : ''}: ${kg(weight)} kg by ${day}`

/** The two figures on offer; neither is on while one is typed in. */
export const kcalChips = (usual: number, target: number | null, pick: string | number | null) =>
  [
    { key: 'now' as const, text: `As now ${fmt(tens(usual))}` },
    ...(target === null ? [] : [{ key: 'target' as const, text: `Target ${fmt(target)}` }]),
  ].map((chip) => ({ ...chip, on: pick === chip.key }))

/**
 * The line to the goal date at so many kcal a day, with the goal, the date and the kcal to
 * change. Goal and date are settings and save at once; other kcal are a what-if until taken as
 * the diet's target. A value that makes no sense is marked and the last good line stays.
 */
function Prediction({ data }: { data: Weights }) {
  const { today, goal, holding, until, scale } = data
  const target = dayTargets(data.data, today).kcal
  const [goalText, setGoalText] = useState<string | null>(null)
  const [kcalText, setKcalText] = useState<string | null>(null)
  // as eaten, the diet's target, or a figure typed in; maintaining starts from the diet
  const [pick, setPick] = useState<'now' | 'target' | number>(
    goal?.mode === 'maintain' && target !== null ? 'target' : 'now',
  )
  const [badDate, setBadDate] = useState<string | null>(null)
  const forecast = data.line()
  const typed = pick === 'now' ? (forecast?.usual ?? null) : pick === 'target' ? target : pick
  // the calories every line below is for
  const shown = typed ?? forecast?.usual ?? 0
  const out =
    forecast &&
    outlook(forecast, { typed: shown, today, goalDate: until, goalKg: goal?.kg ?? forecast.now })
  // How the owner really eats, until another figure is typed.
  const usual = forecast ? tens(forecast.usual) : null
  const number = (text: string) => Number(text.replace(',', '.'))
  const nowKg = scale.at(-1)?.kg ?? null
  /** Null where no goal can be made of the figure. */
  const goalAt = (n: number): Goal | null => {
    if (!(n >= 30 && n <= 300)) return null
    if (!goal) {
      const mode = nowKg !== null && n > nowKg ? 'build' : 'lose'
      return { mode, kg: n, by: null, band: 1, start: nowKg }
    }
    if (wrongWay(goal.mode, n, nowKg)) return null
    return { ...goal, kg: n, start: startFor(goal, goal.mode, n, nowKg) }
  }
  const goalError = (text: string) => {
    const n = number(text)
    if (!(n >= 30 && n <= 300)) return '30 to 300'
    if (goalAt(n)) return null
    return goal?.mode === 'build' ? 'Below your weight' : 'Above your weight'
  }
  const kcalFits = (n: number) =>
    Number.isInteger(n) && n >= LIMITS.kcal.min && n <= LIMITS.kcal.max
  const dateFits = (d: string) => d > today && d <= addDays(today, FURTHEST)
  return (
    <>
      <WeightChart
        data={data}
        range="goal"
        coming={out && out.path.length > 1 ? fromLast(out.path, scale.at(-1)) : []}
        maxHeight={300}
      />
      <Legend by={out ? 'Prediction' : undefined} />
      {out && (
        <p className="wc-result" aria-live="polite">
          <strong>
            {!goal
              ? `${kg(out.kg)} kg`
              : goal.mode === 'maintain'
                ? holding
                  ? holdingLine(holding)
                  : 'No recent weigh-in'
                : out.reached === null
                  ? `${fmt(pick === 'now' ? tens(shown) : shown)} kcal will not reach ${goal.kg} kg`
                  : out.reached === today
                    ? `${goal.kg} kg reached`
                    : `${goal.kg} kg on ${dayFrom(out.reached, today)}`}
          </strong>
          <span>
            {atLine(shown, typed === null || pick === 'now', out.kg, dayFrom(until, today))}
          </span>
        </p>
      )}
      <div className="wc-plan">
        <Field label="Goal, kg" error={goalText === null ? null : goalError(goalText)}>
          {({ id, errorId }) => (
            <input
              id={id}
              className="ui-input"
              inputMode="decimal"
              autoComplete="off"
              aria-describedby={errorId}
              aria-invalid={!!errorId || undefined}
              value={goalText ?? (goal ? String(goal.kg) : '')}
              onFocus={(e) => e.target.select()}
              onBlur={() => goalText && !goalError(goalText) && setGoalText(null)}
              onChange={(e) => {
                setGoalText(e.target.value)
                const next = goalAt(number(e.target.value))
                if (next) void saveSettings({ goal: next })
              }}
            />
          )}
        </Field>
        {goal && goal.mode !== 'maintain' && (
          <DateInput
            label="By"
            value={badDate ?? goal.by ?? ''}
            error={
              (badDate ?? goal.by) && !dateFits(badDate ?? goal.by!)
                ? 'Pick a later day, within 5 years'
                : null
            }
            onChange={(d) => {
              if (!d) return
              setBadDate(dateFits(d) ? null : d)
              if (dateFits(d)) void saveSettings({ goal: { ...goal, by: d } })
            }}
          />
        )}
        {usual !== null && (
          <Field
            label="kcal a day"
            error={
              kcalText !== null && !kcalFits(number(kcalText))
                ? `${fmt(LIMITS.kcal.min)} to ${fmt(LIMITS.kcal.max)}`
                : null
            }
          >
            {({ id, errorId }) => (
              <input
                id={id}
                className="ui-input"
                inputMode="numeric"
                autoComplete="off"
                aria-describedby={errorId}
                aria-invalid={!!errorId || undefined}
                value={kcalText ?? String(pick === 'now' ? usual : (typed ?? usual))}
                onFocus={(e) => e.target.select()}
                onChange={(e) => {
                  setKcalText(e.target.value)
                  const n = number(e.target.value)
                  if (kcalFits(n)) setPick(n)
                }}
              />
            )}
          </Field>
        )}
      </div>
      {usual !== null && (
        <div className="chips tg-chips wc-chips" role="group" aria-label="Which kcal">
          {kcalChips(usual, target, kcalText === null ? pick : null).map(({ key, text, on }) => (
            <button
              key={key}
              type="button"
              className={on ? 'chip pick on' : 'chip pick'}
              aria-pressed={on}
              onClick={() => {
                setKcalText(null)
                setPick(key)
              }}
            >
              {text}
            </button>
          ))}
        </div>
      )}
      {typeof pick === 'number' &&
        pick !== target &&
        kcalText !== null &&
        kcalFits(number(kcalText)) && (
          <Button
            className="wc-use"
            onClick={() => {
              if (goal?.mode === 'maintain') void foodPlan.maintain(goal, pick, scale, today)
              else void foodPlan.useTarget(pick, today)
              setKcalText(null)
              setPick('target')
            }}
          >
            Use {fmt(pick)} as target
          </Button>
        )}
    </>
  )
}

function WeightDialog({ data, onClose }: { data: Weights; onClose: () => void }) {
  const [range, setRange] = useState<Range>('month')
  const [typed, setTyped] = useState<string | null>(null)
  const [day, setDay] = useState(data.today)
  /** The day of the weigh-in picked from the list, while it is being changed. */
  const [editing, setEditing] = useState<string | null>(null)
  const form = useRef<HTMLDivElement>(null)
  const byHand = new Set(data.typed.filter((w) => w.deleted_at === null).map((w) => w.date))
  // The watch's own reading stays on its day: it can be put right there, not moved or deleted.
  const fromWatch = !!editing && !byHand.has(editing)
  const last = data.scale.at(-1)
  const text = typed ?? (last ? kg(last.kg) : '')
  const value = Number(text.replace(',', '.'))
  const valid = value >= 20 && value <= 400
  const done = () => {
    setEditing(null)
    setTyped(null)
    setDay(data.today)
  }
  const save = async () => {
    if (!valid) return
    const rounded = Math.round(value * 10) / 10
    if (editing) {
      await weighIns.change(editing, day, rounded)
      done()
    } else {
      await weighIns.add(day, rounded)
      setTyped(null)
    }
  }
  const pick = (w: WeighIn) => {
    if (editing === w.date) return done()
    setEditing(w.date)
    setDay(w.date)
    setTyped(kg(w.kg))
    // the fields are above the list, out of sight from its far end
    form.current?.scrollIntoView({ block: 'nearest' })
  }
  const remove = async () => {
    if (!editing) return
    await weighIns.remove(editing)
    done()
  }
  const from = fromOf(range, data.today)
  const listed = data.scale.filter((w) => w.date >= from).reverse()
  const predicting = range === 'goal' && !!last
  const ranges: { value: Range; text: string }[] = [
    { value: 'month', text: '1 month' },
    { value: 'quarter', text: '3 months' },
    { value: 'year', text: '1 year' },
    { value: 'goal', text: 'Prediction' },
  ]
  return (
    <Dialog
      title="Weight"
      onClose={onClose}
      closeX
      onDelete={editing && !fromWatch && !predicting ? () => void remove() : undefined}
      deleteLabel="Delete weigh-in"
      className="wc-dialog"
    >
      {last && (
        <>
          <div className="seg-tabs pg-tabs" role="radiogroup" aria-label="Range">
            {ranges.map((r) => (
              <button
                key={r.value}
                type="button"
                role="radio"
                aria-checked={r.value === range}
                className={`tbtn${r.value === range ? ' on' : ''}`}
                onClick={() => setRange(r.value)}
              >
                {r.text}
              </button>
            ))}
          </div>
          {!predicting && (
            <>
              <WeightChart data={data} range={range} maxHeight={300} />
              <Legend />
            </>
          )}
        </>
      )}
      {predicting ? (
        <Prediction data={data} />
      ) : (
        <>
          <div className="wc-add" ref={form}>
            <Field label="kg">
              {({ id }) => (
                <input
                  id={id}
                  className="ui-input"
                  inputMode="decimal"
                  autoComplete="off"
                  value={text}
                  onChange={(e) => setTyped(e.target.value)}
                  onFocus={(e) => e.target.select()}
                />
              )}
            </Field>
            <DateInput
              label="Day"
              value={day}
              max={data.today}
              disabled={fromWatch}
              onChange={(d) => d && setDay(d)}
            />
            {/* submit, so that Enter in a field saves */}
            <Button type="submit" variant="primary" disabled={!valid} onClick={() => void save()}>
              {editing ? 'Save weight' : 'Add weight'}
            </Button>
          </div>
          {last && (
            <ul className="wc-list">
              {listed.map((w) => (
                <li key={w.date}>
                  <button type="button" aria-pressed={editing === w.date} onClick={() => pick(w)}>
                    <span>{dayMonth(w.date)}</span>
                    <span>{kg(w.kg)} kg</span>
                    <Pencil size={14} aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Dialog>
  )
}
