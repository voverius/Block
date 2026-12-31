/** One diet's name, colour and figures. */
import { useState } from 'react'
import { addUp, DIET_COLOURS, gramsOn, LIMITS, weightAt, type Diet } from '../../lib/targets'
import type { WeighIn } from '../../lib/progress'
import { Button, Field } from '../controls'
import { Chips, DietSheetFrame, NumberField } from './parts'
import { dietOfDraft, draftOfDiet, kcalError, macroError, otherUnit, type MacroDraft } from './text'

/** Grams and grams per kg side by side; the one typed in rules. */
function PerKg({
  name,
  value,
  kg,
  rest,
  onChange,
}: {
  name: string
  value: MacroDraft
  kg: number | null
  /** What an empty field comes to, when it takes the rest. */
  rest?: string
  onChange: (value: MacroDraft) => void
}) {
  return (
    <div className="dt-pair">
      {(['g', 'g_kg'] as const).map((unit) => (
        <NumberField
          key={unit}
          label={`${name} ${unit === 'g' ? 'g' : 'g/kg'}`}
          value={value.unit === unit ? value.text : otherUnit(value.text, value.unit, kg)}
          error={value.unit === unit ? macroError(value) : null}
          muted={value.unit !== unit}
          placeholder={unit === 'g' ? rest : undefined}
          onChange={(text) => onChange({ text, unit })}
        />
      ))}
    </div>
  )
}

export function DietSheet({
  diet,
  weighIns,
  today,
  taken,
  onSave,
  onDelete,
  onClose,
}: {
  /** A new one comes with a new id and an empty name. */
  diet: Diet
  weighIns: WeighIn[]
  today: string
  /** The names of the other diets. */
  taken: string[]
  onSave: (diet: Diet) => void
  /** Absent for a new diet and for the last one left. */
  onDelete?: () => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(() => draftOfDiet(diet))
  const [tried, setTried] = useState(false)
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }))
  const kg = weightAt(weighIns, today)
  const made = dietOfDraft(draft)
  const said = dietOfDraft({ ...draft, name: draft.name || 'Diet' })
  const line = said && addUp(said, weighIns, today)
  const grams = said && gramsOn(said, weighIns, today)
  const rest = said?.carbs === 'rest' ? grams!.carbs : null
  const fatRest = said?.fat === 'rest' ? (grams!.fat ?? '') : null
  const plain = (name: string) => name.trim().toLowerCase()
  const twice = taken.some((name) => plain(name) === plain(draft.name))
  const save = () => {
    setTried(true)
    if (!made || twice) return
    onSave(made)
    onClose()
  }
  return (
    <DietSheetFrame
      title={diet.name || 'New diet'}
      onClose={onClose}
      deleteLabel={`Delete ${diet.name}`}
      onDelete={
        onDelete &&
        (() => {
          onDelete()
          onClose()
        })
      }
    >
      <Field
        label="Name"
        error={
          twice
            ? 'Another diet has this name'
            : tried && !draft.name.trim()
              ? 'Give it a name'
              : null
        }
      >
        {({ id }) => (
          <input
            id={id}
            className="ui-input"
            maxLength={LIMITS.name}
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        )}
      </Field>
      <div className="dt-colours" role="group" aria-label="Colour">
        {DIET_COLOURS.map((c, i) => (
          <button
            key={c}
            type="button"
            aria-label={`Colour ${i + 1}`}
            aria-pressed={c === draft.colour}
            onClick={() => set({ colour: c })}
          >
            <i style={{ background: c }} />
          </button>
        ))}
      </div>
      <NumberField
        label="Calories"
        value={draft.kcal}
        onChange={(kcal) => set({ kcal })}
        error={tried || draft.kcal ? kcalError(draft.kcal) : null}
      />
      <PerKg name="Protein" value={draft.protein} kg={kg} onChange={(v) => set({ protein: v })} />
      <PerKg
        name="Fat"
        value={draft.fat}
        kg={kg}
        rest={fatRest === null ? undefined : `rest ${fatRest}`.trim()}
        onChange={(v) => set({ fat: v })}
      />
      <div className="dt-pair">
        <NumberField
          label="Carbs g"
          value={draft.carbs.text}
          placeholder={draft.carbsOpen ? 'open' : rest === null ? 'the rest' : `rest ${rest}`}
          error={macroError(draft.carbs)}
          onChange={(text) => set({ carbs: { text, unit: 'g' } })}
        />
        <NumberField
          label="Fibre g"
          value={draft.fibre.text}
          error={macroError(draft.fibre)}
          onChange={(text) => set({ fibre: { text, unit: 'g' } })}
        />
      </div>
      {!draft.carbs.text && (
        <Chips
          label="Carbs when empty"
          value={draft.carbsOpen ? 'open' : 'rest'}
          options={[
            { value: 'rest', label: 'Carbs: the rest' },
            { value: 'open', label: 'Carbs: open' },
          ]}
          onChange={(v) => set({ carbsOpen: v === 'open' })}
        />
      )}
      {line && (
        <p className="sp-label dt-sum" role="status">
          {line}
        </p>
      )}
      <Button variant="primary" className="sp-big dt-save" onClick={save}>
        Save
      </Button>
    </DietSheetFrame>
  )
}
