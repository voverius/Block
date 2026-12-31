/** Choosing the diet of one day. */
import { useState } from 'react'
import { fmt } from '../../lib/food'
import type { Diet } from '../../lib/targets'
import { Button } from '../controls'
import { dayMonth } from '../progressText'
import { DietSheetFrame } from './parts'
import { weekday } from './text'

export function DaySheet({
  date,
  current,
  diets,
  onOnly,
  onFrom,
  onClose,
}: {
  date: string
  /** The id of the diet the day has. */
  current: string
  diets: Diet[]
  onOnly: (date: string, id: string) => void
  onFrom: (date: string, id: string) => void
  onClose: () => void
}) {
  const [id, setId] = useState(current)
  const chosen = diets.some((d) => d.id === id)
  const done = (write: (date: string, id: string) => void) => () => {
    write(date, id)
    onClose()
  }
  return (
    <DietSheetFrame title={`${weekday(date)} ${dayMonth(date)}`} onClose={onClose}>
      <div className="dt-choice" role="radiogroup" aria-label="Diet">
        {diets.map((d) => (
          <button
            key={d.id}
            type="button"
            role="radio"
            aria-checked={d.id === id}
            className="dt-row dt-diet"
            onClick={() => setId(d.id)}
          >
            <i style={{ background: d.colour }} aria-hidden />
            <span>{d.name}</span>
            <b>{fmt(d.kcal)} kcal</b>
          </button>
        ))}
      </div>
      <Button
        variant="primary"
        className="sp-big dt-save"
        disabled={!chosen}
        onClick={done(onOnly)}
      >
        Only this day
      </Button>
      <Button className="sp-big" disabled={!chosen} onClick={done(onFrom)}>
        From here on
      </Button>
    </DietSheetFrame>
  )
}
