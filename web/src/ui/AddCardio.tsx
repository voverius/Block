/** A cardio done elsewhere, typed in: kind, day, minutes, and km and calories when known. */
import { useState } from 'react'
import { cardio, cardioKinds, kindOf } from '../data/cardio'
import { cardioName } from '../lib/sports'
import { zoneDayKey, zoneMinuteOfDay } from '../lib/zone'
import { DateInput, Dialog, Field, showToast, TimeInput } from './controls'
import { useRows } from './rows'

const SHOWN = 8

/** A typed number, with a comma or a point; null when empty or not above zero. */
const amount = (text: string) => {
  const n = Number(text.replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : null
}

function NumberField(props: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={props.label}>
      {({ id }) => (
        <input
          id={id}
          className="ui-input"
          inputMode="decimal"
          autoComplete="off"
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
        />
      )}
    </Field>
  )
}

export function AddCardio({ onClose }: { onClose: () => void }) {
  const workouts = useRows('workouts')
  const [picked, setPicked] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [day, setDay] = useState(() => zoneDayKey(Date.now()))
  const [minutes, setMinutes] = useState('')
  const [km, setKm] = useState('')
  const [kcal, setKcal] = useState('')
  const [saving, setSaving] = useState(false)
  const kinds = cardioKinds(workouts ?? []).slice(0, SHOWN)
  const kind = kindOf(typed) || picked
  const time = Math.round(amount(minutes) ?? 0)
  // For today it reads "now minus the minutes" until typed over; another day starts empty.
  const [start, setStart] = useState<number | null>()
  const began = Date.now() - time * 60_000
  const today = zoneDayKey(Date.now())
  const usual = time > 0 && day === today && zoneDayKey(began) === day
  const shownStart = start !== undefined ? start : usual ? zoneMinuteOfDay(began) : null
  const [unread, setUnread] = useState(false)
  const ahead = day === today && shownStart !== null && shownStart > zoneMinuteOfDay(Date.now())
  const ready = !!kind && kind !== 'weights' && time > 0 && !unread && !ahead && !saving
  const add = async () => {
    if (!ready) return
    setSaving(true)
    const energy = amount(kcal)
    const { keepBoth } = await cardio.add({
      kind,
      day,
      minutes: time,
      start,
      km: amount(km),
      kcal: energy === null ? null : Math.round(energy),
    })
    if (keepBoth) {
      showToast({
        text: 'Already here from Garmin',
        action: { label: 'Keep both', run: () => void keepBoth() },
      })
    }
    onClose()
  }
  return (
    <Dialog
      title="Add cardio"
      onClose={onClose}
      primary={{ label: 'Add', onSubmit: () => void add(), disabled: !ready }}
      phoneX
      className="ac"
    >
      <div className="ac-kinds" role="group" aria-label="Kind">
        {kinds.map((k) => (
          <button
            key={k}
            type="button"
            className="ac-kind"
            aria-pressed={kind === k}
            onClick={() => {
              setPicked(k)
              setTyped('')
            }}
          >
            {cardioName(k)}
          </button>
        ))}
      </div>
      <Field label="Other kind" hideLabel>
        {({ id }) => (
          <input
            id={id}
            className="ui-input"
            placeholder="Other kind"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        )}
      </Field>
      <div className="ac-when">
        <DateInput label="Day" value={day} max={today} onChange={(d) => d && setDay(d)} />
        <TimeInput
          label="Start"
          value={shownStart}
          onChange={setStart}
          onInvalid={setUnread}
          error={ahead ? 'Later than now' : null}
          optional
        />
      </div>
      <div className="ac-numbers">
        <NumberField label="Minutes" value={minutes} onChange={setMinutes} />
        <NumberField label="km" value={km} onChange={setKm} />
        <NumberField label="kcal" value={kcal} onChange={setKcal} />
      </div>
    </Dialog>
  )
}
