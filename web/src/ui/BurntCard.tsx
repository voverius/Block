/** Today's calories and steps; nothing at all while there are none. */
import { fmt } from '../lib/food'
import { burntParts } from '../lib/history'
import type { Workout } from '../lib/types'
import { CardHead } from './CardHead'
import { useToday } from './foodData'
import { useGarmin } from './garminData'
import { Flame } from './icons'

export function BurntCard({ workouts }: { workouts: Workout[] }) {
  const { watch, activities } = useGarmin()
  const today = useToday()
  const day = watch.find((d) => d.date === today && d.deleted_at === null)
  const burnt = burntParts(day, activities, today, workouts)
  const parts = burnt
    ? [
        { name: 'Moving', value: burnt.moving, color: 'var(--sport-move)' },
        { name: 'Weights', value: burnt.weights, color: 'var(--sport-weights)' },
        { name: 'Cardio', value: burnt.cardio, color: 'var(--sport-cardio)' },
      ].filter((p) => p.value > 0)
    : []
  const steps = day?.steps ?? null
  if (burnt === null && steps === null) return null
  return (
    <section className="sp-card">
      {burnt !== null && (
        <>
          <CardHead
            icon={<Flame />}
            title="Burnt"
            tone="var(--sport-move)"
            right={<strong>{fmt(burnt.total)} kcal</strong>}
          />
          <span className="bn-bar" aria-hidden>
            {parts.map((p) => (
              <span key={p.name} style={{ flexGrow: p.value, background: p.color }} />
            ))}
          </span>
          <ul className="bn-parts">
            {parts.map((p) => (
              <li key={p.name}>
                <i style={{ background: p.color }} />
                {p.name} {fmt(p.value)}
              </li>
            ))}
          </ul>
        </>
      )}
      {steps !== null && (
        <dl className="bn-two">
          <div>
            <dt className="sp-label">Steps</dt>
            <dd>{fmt(steps)}</dd>
          </div>
        </dl>
      )}
    </section>
  )
}
