/** A row of the eaten list opened: a meal, the drinks of one kind, or a yolo day. */
import { useState, type KeyboardEvent } from 'react'
import { useIsMobile } from '../app'
import { drinkKind, drinkMl, DRINKS, fmt, fmtPortions, scale } from '../lib/food'
import { food } from '../data/food'
import type { FoodEntry } from '../lib/types'
import { Button, Dialog, IconButton } from './controls'
import { Trash2 } from './icons'
import { NumberInput, numberOf } from './FoodParts'

const AMOUNTS: [number, string][] = [
  [0.5, '½'],
  [1, '1'],
  [1.5, '1½'],
  [2, '2'],
]

/** Enter in a field saves, as it does where the dialog has its own Save. */
function enter(e: KeyboardEvent, save: () => void) {
  if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
  e.preventDefault()
  save()
}

export function EntryDialog({ entry, onClose }: { entry: FoodEntry; onClose: () => void }) {
  const [amount, setAmount] = useState(fmtPortions(entry.portions))
  const [typed, setTyped] = useState<string | null>(null)
  const phone = useIsMobile()
  const portions = numberOf(amount)
  const by = portions && entry.portions > 0 ? portions / entry.portions : 1
  const shown = String(Math.round(scale(entry, by).kcal ?? 0))
  const kcal = numberOf(typed ?? shown)
  const save = () => {
    if (!portions || kcal === null) return
    void food.editEntry(entry.id, { portions, ...(typed !== null && { kcal }) })
    onClose()
  }
  return (
    <Dialog
      title={entry.name}
      onClose={onClose}
      // On the phone the sheet has its X top right, and Save is in it.
      primary={
        phone ? undefined : { label: 'Save', onSubmit: save, disabled: !portions || kcal === null }
      }
      closeX={phone}
      onDelete={() => {
        void food.deleteEntry(entry.id)
        onClose()
      }}
      deleteLabel={`Delete ${entry.name}`}
    >
      <div className="sp fd-add" onKeyDown={(e) => phone && enter(e, save)}>
        <div className="fd-chips" role="group" aria-label="Amount">
          {AMOUNTS.map(([n, label]) => (
            <button
              type="button"
              key={n}
              aria-pressed={portions === n}
              onClick={() => {
                setAmount(String(n))
                setTyped(null)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="fd-grid">
          <NumberInput
            label="Amount"
            value={amount}
            onChange={(v) => {
              setAmount(v)
              setTyped(null)
            }}
          />
          <NumberInput label="kcal" value={typed ?? shown} onChange={setTyped} />
        </div>
        {phone && (
          <Button
            variant="primary"
            className="sp-wide"
            disabled={!portions || kcal === null}
            onClick={save}
          >
            Save
          </Button>
        )}
      </div>
    </Dialog>
  )
}

/** Each drink of the row with its own size; a size is kept as soon as it is picked. */
export function DrinkDialog({ entries, onClose }: { entries: FoodEntry[]; onClose: () => void }) {
  const name = entries[0]!.name
  return (
    <Dialog title={name} onClose={onClose} closeX>
      <div className="sp fd-add">
        {[...entries]
          .sort((a, b) => a.created_at - b.created_at)
          .map((e, i) => (
            <Drink key={e.id} entry={e} n={entries.length > 1 ? i + 1 : null} />
          ))}
      </div>
    </Dialog>
  )
}

function Drink({ entry, n }: { entry: FoodEntry; n: number | null }) {
  const [typed, setTyped] = useState<string | null>(null)
  const kind = drinkKind(entry)!
  const ml = drinkMl(entry, kind)
  const label = `${entry.name}${n === null ? '' : ` ${n}`}`
  return (
    <div className="fd-drink">
      <div className="fd-rings-top">
        <span>
          {label}
          {entry.portions !== 1 && ` × ${fmtPortions(entry.portions)}`}
        </span>
        <b>{fmt(entry.kcal)} kcal</b>
        <IconButton
          type="button"
          className="fd-bin"
          label={`Delete ${label}`}
          icon={<Trash2 size={18} />}
          onClick={() => void food.deleteEntry(entry.id)}
        />
      </div>
      <div className="fd-chips" role="group" aria-label={`Size of ${label}`}>
        {DRINKS[kind].sizes.map((size) => (
          <button
            type="button"
            key={size}
            aria-pressed={ml === size}
            onClick={() => {
              setTyped(null)
              void food.setDrinkSize(entry.id, size)
            }}
          >
            {size}
          </button>
        ))}
        <input
          aria-label={`ml of ${label}`}
          inputMode="numeric"
          value={typed ?? String(ml)}
          onChange={(e) => {
            setTyped(e.target.value)
            const value = numberOf(e.target.value)
            // Under 10 ml is the start of a number still being typed.
            if (value !== null && value >= 10) void food.setDrinkSize(entry.id, value)
          }}
        />
        <span className="sp-label">ml</span>
      </div>
    </div>
  )
}

export function YoloDialog({
  date,
  yolo,
  onClose,
}: {
  date: string
  yolo: number
  onClose: () => void
}) {
  const [typed, setTyped] = useState(String(yolo))
  const value = numberOf(typed)
  const phone = useIsMobile()
  const save = () => {
    if (value === null) return
    void food.setYolo(date, value)
    onClose()
  }
  return (
    <Dialog
      title="Yolo day"
      onClose={onClose}
      primary={phone ? undefined : { label: 'Save', disabled: value === null, onSubmit: save }}
      closeX={phone}
      onDelete={() => {
        void food.setYolo(date, null)
        onClose()
      }}
      deleteLabel="Remove yolo day"
    >
      <div className="sp fd-add" onKeyDown={(e) => phone && enter(e, save)}>
        <div className="fd-chips" role="group" aria-label="Calories">
          {[3000, 4000, 5000].map((n) => (
            <Button
              key={n}
              type="button"
              aria-pressed={value === n}
              onClick={() => setTyped(String(n))}
            >
              {fmt(n)}
            </Button>
          ))}
        </div>
        <NumberInput label="Calories for the day" value={typed} onChange={setTyped} />
        {phone && (
          <Button variant="primary" className="sp-wide" disabled={value === null} onClick={save}>
            Save
          </Button>
        )}
      </div>
    </Dialog>
  )
}
