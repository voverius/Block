/** Where the burnt calories come from. */
import { useState } from 'react'
import { fmt } from '../../lib/food'
import { BURN_LIMITS, type Burn } from '../../lib/goal'
import { within } from '../../lib/targets'
import { Button } from '../controls'
import { Chips, DietSheetFrame, NumberField } from './parts'
import { numberIn } from './text'

export function BurnSheet({
  burn,
  garmin,
  onSave,
  onClose,
}: {
  burn: Burn
  /** The watch's average a day; null without one. */
  garmin: number | null
  onSave: (burn: Burn) => void
  onClose: () => void
}) {
  const [source, setSource] = useState(burn.source)
  const [height, setHeight] = useState(String(burn.height ?? ''))
  const [year, setYear] = useState(String(burn.birthYear ?? ''))
  const [sex, setSex] = useState(burn.sex)
  const [typed, setTyped] = useState(String(burn.typed ?? ''))
  const [tried, setTried] = useState(false)
  const fits = (text: string, limits: { min: number; max: number }) => {
    const n = numberIn(text)
    return n !== null && within(n, limits) ? Math.round(n) : null
  }
  const h = fits(height, BURN_LIMITS.height)
  const y = fits(year, BURN_LIMITS.birthYear)
  const t = fits(typed, BURN_LIMITS.typed)
  const wrong = (value: number | null, limits: { min: number; max: number }) =>
    tried && value === null ? `${limits.min} to ${limits.max}` : null
  const save = () => {
    setTried(true)
    if (source === 'body' && (h === null || y === null || !sex)) return
    if (source === 'typed' && t === null) return
    onSave({ source, height: h, birthYear: y, sex, typed: t })
    onClose()
  }
  return (
    <DietSheetFrame title="Burnt a day" onClose={onClose}>
      <Chips
        label="From"
        value={source}
        options={[
          { value: 'garmin', label: 'Garmin' },
          { value: 'body', label: 'My body' },
          { value: 'typed', label: 'A number' },
        ]}
        onChange={setSource}
      />
      {source === 'garmin' && (
        <p>{garmin === null ? 'Nothing from Garmin yet' : `${fmt(garmin)} kcal`}</p>
      )}
      {source === 'body' && (
        <>
          <div className="dt-pair">
            <NumberField
              label="Height cm"
              value={height}
              onChange={setHeight}
              error={wrong(h, BURN_LIMITS.height)}
            />
            <NumberField
              label="Birth year"
              value={year}
              onChange={setYear}
              error={wrong(y, BURN_LIMITS.birthYear)}
            />
          </div>
          <Chips
            label="Sex"
            value={sex}
            options={[
              { value: 'female', label: 'Female' },
              { value: 'male', label: 'Male' },
            ]}
            onChange={setSex}
          />
          {tried && !sex && <span className="ui-field-error">Choose one</span>}
        </>
      )}
      {source === 'typed' && (
        <NumberField
          label="kcal a day"
          value={typed}
          onChange={setTyped}
          error={wrong(t, BURN_LIMITS.typed)}
        />
      )}
      <Button variant="primary" className="sp-big dt-save" onClick={save}>
        Save
      </Button>
    </DietSheetFrame>
  )
}

/** One weight for today, which the body's figures need. */
export function WeighSheet({
  onSave,
  onClose,
}: {
  onSave: (kg: number) => void
  onClose: () => void
}) {
  const [text, setText] = useState('')
  const [tried, setTried] = useState(false)
  const n = numberIn(text)
  const kg = n !== null && n >= 20 && n <= 400 ? Math.round(n * 10) / 10 : null
  return (
    <DietSheetFrame title="Weigh in" onClose={onClose}>
      <NumberField
        label="Weight kg"
        value={text}
        onChange={setText}
        error={tried && kg === null ? '20 to 400' : null}
      />
      <Button
        variant="primary"
        className="sp-big dt-save"
        onClick={() => {
          setTried(true)
          if (kg === null) return
          onSave(kg)
          onClose()
        }}
      >
        Save
      </Button>
    </DietSheetFrame>
  )
}
