/** Setting the goal. */
import { useState } from 'react'
import { GOAL_LIMITS, startFor, wayOf, wrongWay, type Goal, type GoalMode } from '../../lib/goal'
import { fmt } from '../../lib/food'
import { within } from '../../lib/targets'
import { Button, DateInput } from '../controls'
import { Chips, DietSheetFrame, NumberField, ResultLine } from './parts'
import { day, numberIn } from './text'

const MODES: { value: GoalMode; label: string }[] = [
  { value: 'lose', label: 'Lose' },
  { value: 'maintain', label: 'Maintain' },
  { value: 'build', label: 'Build' },
]

/** The typed number inside its limits, or what they are. */
function read(text: string, limits: { min: number; max: number }) {
  const n = numberIn(text)
  return n !== null && within(n, limits)
    ? { value: n, error: null }
    : { value: null, error: `${limits.min} to ${limits.max}` }
}

export function GoalSheet({
  goal,
  today,
  kcal,
  eat,
  nowKg,
  outlook,
  onSave,
  onClose,
}: {
  goal: Goal | null
  today: string
  /** The calories chosen for today. */
  kcal: number | null
  /** What saving a goal to maintain starts to eat; null when nothing tells. */
  eat: (goal: Goal) => number | null
  nowKg: number | null
  /** When those calories get a goal there; null when nothing can be foreseen. */
  outlook: (goal: Goal) => { reached: string | null; earliest: string | null } | null
  onSave: (goal: Goal) => void
  onClose: () => void
}) {
  const [mode, setMode] = useState<GoalMode>(goal?.mode ?? 'lose')
  const [kg, setKg] = useState(goal ? String(goal.kg) : '')
  const [by, setBy] = useState(goal?.by ?? null)
  const [band, setBand] = useState(String(goal?.band ?? 1))
  const [tried, setTried] = useState(false)
  const weight = read(kg, GOAL_LIMITS.kg)
  const wide = read(band, GOAL_LIMITS.band)
  const way = goal ? wayOf(goal) : undefined
  const made: Goal | null =
    weight.value === null || (mode === 'maintain' && wide.value === null)
      ? null
      : {
          mode,
          kg: weight.value,
          by,
          band: wide.value ?? 1,
          start: startFor(goal, mode, weight.value, nowKg),
          ...(mode === 'maintain' && way && { from: way }),
        }
  // an unchanged goal stays savable, reached or not
  const behind =
    made !== null &&
    !(goal?.mode === mode && goal.kg === made.kg) &&
    wrongWay(mode, made.kg, made.start)
  const fault = behind ? `${mode === 'lose' ? 'More' : 'Less'} than you weigh` : null
  const shown = made && mode !== 'maintain' && !behind ? made : null
  const seen = shown && kcal !== null ? outlook(shown) : null
  const eats = made && mode === 'maintain' ? eat(made) : null
  // a day already saved is not moved by looking at it
  const changed = made && (made.mode !== goal?.mode || made.kg !== goal.kg || made.by !== goal.by)
  const soonest = changed ? (seen?.earliest ?? null) : null
  const save = () => {
    setTried(true)
    if (!made || behind) return
    onSave(soonest ? { ...made, by: soonest } : made)
    onClose()
  }
  return (
    <DietSheetFrame title="Goal" onClose={onClose}>
      <Chips label="Goal" value={mode} options={MODES} onChange={setMode} />
      <div className="dt-pair">
        <NumberField
          label="Weight kg"
          value={kg}
          onChange={setKg}
          error={tried ? (weight.error ?? fault) : null}
        />
        {mode === 'maintain' ? (
          <NumberField
            label="Band ± kg"
            value={band}
            onChange={setBand}
            error={tried ? wide.error : null}
          />
        ) : (
          <DateInput label="By" value={by} onChange={setBy} />
        )}
      </div>
      {eats !== null && (
        <p className="dt-result" role="status">
          Maintain diet at {fmt(eats)} kcal
        </p>
      )}
      {shown && seen && (
        <p className="dt-result" role="status">
          {soonest ? (
            `Earliest ${day(soonest, today)}`
          ) : (
            <ResultLine
              today={today}
              kcal={kcal!}
              kg={shown.kg}
              by={shown.by}
              reached={seen.reached}
            />
          )}
        </p>
      )}
      <Button variant="primary" className="sp-big dt-save" onClick={save}>
        Save
      </Button>
    </DietSheetFrame>
  )
}
