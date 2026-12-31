/** The goal weight is reached: said on Overview too, with the way on. */
import { foodPlan } from '../../data/foodPlan'
import { maintenanceOn } from '../../lib/dayTargets'
import { isReached, keepKcal, type Goal } from '../../lib/goal'
import { weights } from '../../lib/weights'
import { Button } from '../controls'
import { useDietData } from '../dietData'
import { maintaining, startMaintaining } from './text'
import './diet.css'

export function ReachedCard() {
  const { ready, data, goal, today } = useDietData()
  if (!ready || !goal) return null
  const scale = weights(data.watch, data.weighIns)
  if (!isReached(goal, scale, today)) return null
  const next: Goal = maintaining(goal, scale.at(-1)!.kg)
  const eats = keepKcal(next, scale, today, maintenanceOn(data, today)?.kcal ?? null)
  return (
    <section className="sp-card dt-reached dt-line" aria-label="Goal">
      <p className="dt-holding">{goal.kg} kg reached</p>
      <Button onClick={() => void foodPlan.maintain(next, eats, scale, today)}>
        {startMaintaining(eats)}
      </Button>
    </section>
  )
}
