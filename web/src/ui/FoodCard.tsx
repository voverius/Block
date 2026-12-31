import { router } from '../lib/route'
import { dayRing } from '../lib/dayRing'
import { fmt, ringState } from '../lib/food'
import { useDietData } from './dietData'
import { useGarmin } from './garminData'
import { useRows } from './rows'
import { Utensils } from './icons'
import { CardHead } from './CardHead'

/** The way from the Sports screen to Food: what is left of today. */
export function FoodCard() {
  const { data, today } = useDietData()
  const { activities } = useGarmin()
  const workouts = useRows('workouts')
  const { budget, total } = dayRing(data, activities, today, workouts)
  // With no target the card says what was eaten.
  const ring = budget.total === null ? null : ringState(total, budget.total)
  return (
    <button
      className={ring?.word === 'over' ? 'sp-card fd-link fd-over' : 'sp-card fd-link'}
      onClick={() => router.go({ dest: 'food' })}
    >
      <CardHead icon={<Utensils />} title="Food" tone="var(--block-yellow)" />
      <span className="sp-title">
        <strong>{ring ? `${fmt(ring.number)} ${ring.word}` : `${fmt(total)} eaten`}</strong>
        {budget.total !== null && (
          <span className="sp-label">
            {fmt(total)} of {fmt(budget.total)} kcal
          </span>
        )}
      </span>
      {budget.total !== null && (
        <span className="fd-bar" aria-hidden>
          <span style={{ width: `${Math.min(1, total / budget.total) * 100}%` }} />
        </span>
      )}
    </button>
  )
}
