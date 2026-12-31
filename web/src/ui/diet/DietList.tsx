/** The diets, each with today's figures. */
import { fmt } from '../../lib/food'
import { gramsOn, type Diet } from '../../lib/targets'
import type { WeighIn } from '../../lib/progress'
import { Button } from '../controls'
import { Plus } from '../icons'
import { macroLine } from './text'
import './diet.css'

export function DietList({
  diets,
  weighIns,
  today,
  todayId,
  onOpen,
  onNew,
}: {
  diets: Diet[]
  weighIns: WeighIn[]
  today: string
  /** The diet of today. */
  todayId: string | null
  onOpen: (id: string) => void
  onNew: () => void
}) {
  return (
    <section className="sp-card dt-list" aria-label="Diets">
      {diets.map((d) => (
        <button key={d.id} type="button" className="dt-row dt-diet" onClick={() => onOpen(d.id)}>
          <i style={{ background: d.colour }} aria-hidden />
          <span>
            <strong>
              {d.name}
              {d.id === todayId && <em>Today</em>}
            </strong>
            <span className="sp-label">{macroLine(gramsOn(d, weighIns, today))}</span>
          </span>
          <b>{fmt(d.kcal)} kcal</b>
        </button>
      ))}
      <Button variant="ghost" icon={<Plus size={18} />} onClick={onNew}>
        New diet
      </Button>
    </section>
  )
}
