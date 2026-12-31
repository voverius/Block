/** The goal in a line, and what is burnt a day. */
import { fmt } from '../../lib/food'
import { progressTo, type Goal, type Holding } from '../../lib/goal'
import { Button } from '../controls'
import { ChevronRight } from '../icons'
import { dayMonthYear } from '../progressText'
import { ResultLine } from './parts'
import { startMaintaining } from './text'
import './diet.css'

export interface GoalCardProps {
  goal: Goal | null
  today: string
  /** The calories the reach day is for; null when nothing can be foreseen. */
  kcal: number | null
  /** The calories of today; null when nothing tells. */
  eating: number | null
  /** When they reach the goal weight; null when the forecast never does. */
  reachDay: string | null
  /** Maintain only; null without a recent weigh-in. */
  holding: Holding | null
  reached: boolean
  /** The last weigh-in; null without one. */
  nowKg: number | null
  /** The day of that weigh-in, once it is too old to judge by. */
  nowOn?: string | null
  /** Calories burnt a day; null when nothing tells. */
  burns: number | null
  /** `burns` is what held the weight as measured, not what was burnt. */
  measured: boolean
  /** What starting to maintain would eat; null when unknown. */
  startAt: number | null
  onOpen: () => void
  onBurn: () => void
  /** Eat the step the holding line names. */
  onApply: () => void
  onMaintain: () => void
  /** Set while the body's figures wait for a weigh-in. */
  onWeigh?: () => void
}

/** A measured figure is not what was burnt, so it does not claim to be. */
function burnLine(burns: number | null, measured: boolean) {
  if (burns === null) return 'Burns a day: unknown'
  if (measured) return `${fmt(burns)} kcal a day holds your weight`
  return `Burns about ${fmt(burns)} a day`
}

const TITLES = { lose: 'Lose to', maintain: 'Maintain', build: 'Build to' }

const kilos = (kg: number | null) => (kg === null ? '–' : `${Math.round(kg * 10) / 10} kg`)

/** Now on the left, the goal on the right; opens the goal. */
function Weights({
  goal,
  now,
  on,
  onOpen,
}: {
  goal: Goal
  now: number | null
  on?: string | null
  onOpen: () => void
}) {
  const band = goal.mode === 'maintain' ? ` ±${goal.band}` : ''
  return (
    <button
      type="button"
      className="dt-row dt-weights"
      aria-label={`${TITLES[goal.mode]} ${goal.kg} kg${band}`}
      onClick={onOpen}
    >
      <span>
        <strong>{kilos(now)}</strong>
        <small>{on ? <time dateTime={on}>{dayMonthYear(on)}</time> : 'now'}</small>
      </span>
      <span>
        <b>{kilos(goal.kg)}</b>
        <small>goal{band}</small>
      </span>
      <ChevronRight size={20} />
    </button>
  )
}

/** The way from the start weight to the goal. */
function Progress({ goal, now }: { goal: Goal; now: number | null }) {
  const share = progressTo(goal.start, now, goal.kg)
  if (share === null) return null
  const percent = Math.round(share * 100)
  return (
    <div
      className="dt-bar"
      role="progressbar"
      aria-label={`From ${kilos(goal.start)}`}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <i style={{ width: `${percent}%` }} />
    </div>
  )
}

/** The band in the middle of twice its width either side, the weight as a dot. */
function Band({ goal, holding }: { goal: Goal; holding: Holding }) {
  const at = 50 + ((holding.kg - goal.kg) / (goal.band * 4)) * 100
  return (
    <div className="dt-band" data-state={holding.state} aria-hidden>
      <i />
      <b style={{ left: `${Math.min(100, Math.max(0, Math.round(at)))}%` }} />
    </div>
  )
}

/** A figure this close to what is eaten is not worth a button. */
const CLOSE = 100

function Status(props: GoalCardProps) {
  const { goal, today, kcal, eating, reachDay, holding, onApply } = props
  if (!goal) return null
  if (goal.mode === 'maintain') {
    if (!holding) return props.onWeigh ? null : <p className="sp-label">No recent weigh-in</p>
    if (holding.state === 'holding') {
      const off =
        holding.kcal !== null && eating !== null && Math.abs(holding.kcal - eating) >= CLOSE
      return (
        <div className="dt-line">
          <p className="dt-holding">Holding</p>
          {off && <Button onClick={onApply}>Eat {fmt(holding.kcal!)}</Button>}
        </div>
      )
    }
    const above = holding.state === 'above'
    // a step is only named while it points the way from what is eaten now
    const moves =
      holding.kcal === null ||
      eating === null ||
      (above ? holding.kcal < eating : holding.kcal > eating)
    return (
      <div className="dt-line">
        <p>
          {holding.off} kg {holding.state}
          {moves && `, eat ${fmt(holding.step)} ${above ? 'less' : 'more'}`}
        </p>
        {moves && holding.kcal !== null && (
          <Button variant="primary" onClick={onApply}>
            Eat {fmt(holding.kcal)}
          </Button>
        )}
      </div>
    )
  }
  if (kcal === null) return null
  return (
    <p>
      <ResultLine today={today} kcal={kcal} kg={goal.kg} by={goal.by} reached={reachDay} />
    </p>
  )
}

export function GoalCard(props: GoalCardProps) {
  const { goal, reached, holding, nowKg, nowOn, burns, measured, startAt } = props
  const { onOpen, onBurn, onMaintain } = props
  const keeping = goal?.mode === 'maintain'
  // the dot and the line beside it speak of the same weight
  const now = keeping ? (holding?.kg ?? null) : nowKg
  return (
    <section className="sp-card dt-goal" aria-label="Goal">
      {!goal ? (
        <Button variant="primary" className="sp-big" onClick={onOpen}>
          Set a goal
        </Button>
      ) : (
        <>
          <Weights goal={goal} now={now} on={keeping ? null : nowOn} onOpen={onOpen} />
          {keeping
            ? holding && <Band goal={goal} holding={holding} />
            : !nowOn && <Progress goal={goal} now={now} />}
          {reached && !keeping ? (
            <div className="dt-line">
              <p className="dt-holding">{goal.kg} kg reached</p>
              <Button variant="primary" onClick={onMaintain}>
                {startMaintaining(startAt)}
              </Button>
            </div>
          ) : (
            <Status {...props} />
          )}
        </>
      )}
      {props.onWeigh && (
        <div className="dt-line">
          <p>{nowKg === null ? 'No weight yet' : 'No recent weigh-in'}</p>
          <Button onClick={props.onWeigh}>Weigh in</Button>
        </div>
      )}
      <button type="button" className="dt-row dt-burn" onClick={onBurn}>
        <span>{burnLine(burns, measured)}</span>
        <ChevronRight size={18} />
      </button>
    </section>
  )
}
