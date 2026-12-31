/** A new exercise, or the edit of one. It lies over the page, so what is below stays as it was. */
import { useRef, useState } from 'react'
import { sports, type ExerciseInput } from '../data/sports'
import { DRAWING_URLS } from '../lib/drawingUrls'
import { dayOfMuscle, halfOfMuscle, MUSCLES } from '../lib/muscles'
import { capital } from '../lib/sports'
import { EXERCISE_KITS, type Exercise, type Measure } from '../lib/types'
import { ToggleChips } from './chips'
import { Button, Select, Sheet } from './controls'
import { DAYS, HALVES, useWide } from './ExerciseFilters'
import { Thumb } from './ExercisePicker'

const MEASURES: { value: Measure; label: string }[] = [
  { value: 'weight_reps', label: 'Weight and reps' },
  { value: 'reps', label: 'Reps' },
  { value: 'seconds', label: 'Seconds' },
]

/** "Barbell-Row_4beb….png" reads as "Barbell Row". */
const drawingName = (url: string) =>
  url
    .slice(url.lastIndexOf('/') + 1, url.indexOf('.png'))
    .replace(/_[0-9a-f]{8}-[0-9a-f-]+$/, '')
    .replace(/[-_]+/g, ' ')
    .trim()

const options = (values: readonly string[]) =>
  values.map((value) => ({ value, label: capital(value) }))

const blank: ExerciseInput = {
  name: '',
  muscles: [],
  day: 'Core',
  half: 'Core',
  kit: 'Machine',
  measure: 'weight_reps',
  guide_url: null,
  image: null,
  rest_seconds: 90,
  weight_step: 2.5,
}

export function ExerciseForm({
  exercise,
  initial,
  onSaved,
  onClose,
}: {
  /** The one being edited. */
  exercise?: Exercise
  /** What a new one starts with. */
  initial?: Partial<ExerciseInput>
  onSaved: (exerciseId: string) => void
  onClose: () => void
}) {
  const wide = useWide()
  const [draft, setDraft] = useState<ExerciseInput>(() => {
    const from: ExerciseInput = { ...blank, ...(exercise ?? initial) }
    const main = from.muscles[0]
    if (exercise || !main) return from
    return { ...from, day: dayOfMuscle(main), half: halfOfMuscle(main) }
  })
  const [step, setStep] = useState(String(draft.weight_step))
  const [choosing, setChoosing] = useState(false)
  const [find, setFind] = useState('')
  const busy = useRef(false)
  const set = (patch: Partial<ExerciseInput>) => setDraft((d) => ({ ...d, ...patch }))
  const [main = '', ...others] = draft.muscles
  const setMain = (muscle: string) =>
    set({
      muscles: [muscle, ...others.filter((m) => m !== muscle)],
      day: dayOfMuscle(muscle),
      half: halfOfMuscle(muscle),
    })
  const link = draft.guide_url?.trim() ?? ''
  const badLink = link !== '' && !/^https?:\/\/\S+$/i.test(link)
  const ready = draft.name.trim() !== '' && main !== '' && !badLink
  const save = async () => {
    if (!ready || busy.current) return
    busy.current = true
    const id = await sports.saveExercise({
      id: exercise?.id,
      name: draft.name,
      muscles: draft.muscles,
      day: draft.day,
      half: draft.half,
      kit: draft.kit,
      measure: draft.measure,
      image: draft.image,
      guide_url: link || null,
      rest_seconds: draft.rest_seconds,
      weight_step: Number(step.replace(',', '.')) || blank.weight_step,
    })
    onSaved(id)
  }
  const title = exercise ? 'Edit exercise' : 'New exercise'
  const look = find.trim().toLowerCase()
  return (
    <Sheet
      label={choosing ? 'Picture' : title}
      title={choosing ? 'Picture' : title}
      onClose={onClose}
      onBack={choosing ? () => setChoosing(false) : undefined}
      closeX={!choosing}
      className={wide ? 'ex-form fd-dialog' : 'ex-form'}
    >
      {choosing ? (
        <>
          <input
            className="sp-input"
            type="search"
            aria-label="Search pictures"
            placeholder="Search"
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
          <div className="ex-pictures">
            {[null, ...DRAWING_URLS]
              .filter((url) => !look || (url && drawingName(url).toLowerCase().includes(look)))
              .map((url) => {
                const name = url ? drawingName(url) : 'No picture'
                return (
                  <button
                    key={url ?? ''}
                    type="button"
                    aria-label={name}
                    title={name}
                    aria-pressed={draft.image === url}
                    onClick={() => {
                      set({ image: url })
                      setChoosing(false)
                    }}
                  >
                    <Thumb exercise={{ image: url, name }} />
                  </button>
                )
              })}
          </div>
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <label className="wk-field">
            <span className="sp-label">Name</span>
            <input
              className="sp-input"
              value={draft.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          </label>
          <Select
            label="Main muscle"
            value={main || null}
            options={options(MUSCLES)}
            onChange={setMain}
          />
          <div className="wk-field">
            <span className="sp-label">Other muscles</span>
            <ToggleChips
              label="Other muscles"
              options={MUSCLES.filter((m) => m !== main).map(capital)}
              selected={others.map(capital)}
              onToggle={(chip) => {
                const m = chip.toLowerCase()
                set({
                  muscles: main
                    ? [
                        main,
                        ...(others.includes(m) ? others.filter((x) => x !== m) : [...others, m]),
                      ]
                    : [m],
                  ...(main ? {} : { day: dayOfMuscle(m), half: halfOfMuscle(m) }),
                })
              }}
            />
          </div>
          <div className="ex-two">
            <Select
              label="Day"
              value={draft.day}
              options={options(DAYS) as { value: ExerciseInput['day']; label: string }[]}
              onChange={(day) => set({ day })}
            />
            <Select
              label="Body"
              value={draft.half}
              options={options(HALVES) as { value: ExerciseInput['half']; label: string }[]}
              onChange={(half) => set({ half })}
            />
            <Select
              label="Equipment"
              value={draft.kit}
              options={options(EXERCISE_KITS) as { value: ExerciseInput['kit']; label: string }[]}
              onChange={(kit) => set({ kit })}
            />
            <Select
              label="Counted in"
              value={draft.measure}
              options={MEASURES}
              onChange={(measure) => set({ measure })}
            />
            <label className="wk-field">
              <span className="sp-label">Weight step, kg</span>
              <input
                className="sp-input"
                inputMode="decimal"
                maxLength={5}
                value={step}
                onChange={(e) => setStep(e.target.value.replace(/[^\d.,]/g, ''))}
              />
            </label>
          </div>
          <label className="wk-field">
            <span className="sp-label">Link</span>
            <input
              className="sp-input"
              type="url"
              placeholder="https://"
              value={draft.guide_url ?? ''}
              onChange={(e) => set({ guide_url: e.target.value })}
            />
            {badLink && <span className="ui-field-error">Starts with http:// or https://</span>}
          </label>
          <button type="button" className="sp-item ex-choose" onClick={() => setChoosing(true)}>
            <Thumb exercise={draft} />
            <span>{draft.image ? 'Change picture' : 'Choose a picture'}</span>
          </button>
          <div className="ex-actions">
            {wide && (
              <Button variant="ghost" className="sp-big" onClick={onClose}>
                Cancel
              </Button>
            )}
            <Button type="submit" variant="primary" className="sp-big" disabled={!ready}>
              Save
            </Button>
          </div>
        </form>
      )}
    </Sheet>
  )
}
