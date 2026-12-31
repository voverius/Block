/** Fasting: on or off on the page, the eating hours in a sheet. */
import { useState } from 'react'
import { Button, TimeInput } from '../controls'
import { ChevronRight } from '../icons'
import { DietSheetFrame } from './parts'
import { span } from './text'
import './diet.css'

export function FastingCard({
  on,
  from,
  to,
  onToggle,
  onOpen,
}: {
  on: boolean
  /** Minutes after midnight; `to` before `from` runs past midnight. */
  from: number
  to: number
  onToggle: (on: boolean) => void
  onOpen: () => void
}) {
  return (
    <section className="sp-card dt-fasting" aria-label="Fasting">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        className="fd-toggle"
        onClick={() => onToggle(!on)}
      >
        <span>Fasting</span>
        <i aria-hidden />
      </button>
      {on && (
        <button type="button" className="dt-row" onClick={onOpen}>
          <span>Eat {span(from, to)}</span>
          <ChevronRight size={18} />
        </button>
      )}
    </section>
  )
}

export function FastingSheet({
  from,
  to,
  onSave,
  onClose,
}: {
  from: number
  to: number
  onSave: (from: number, to: number) => void
  onClose: () => void
}) {
  const [start, setStart] = useState<number | null>(from)
  const [end, setEnd] = useState<number | null>(to)
  const [tried, setTried] = useState(false)
  const ok = start !== null && end !== null && start !== end
  return (
    <DietSheetFrame title="Eating hours" onClose={onClose}>
      <div className="dt-pair">
        <TimeInput label="Start" value={start} onChange={setStart} />
        <TimeInput label="End" value={end} onChange={setEnd} />
      </div>
      {tried && !ok && <span className="ui-field-error">Start and end must differ</span>}
      <Button
        variant="primary"
        className="sp-big dt-save"
        onClick={() => {
          setTried(true)
          if (!ok) return
          onSave(start!, end!)
          onClose()
        }}
      >
        Save
      </Button>
    </DietSheetFrame>
  )
}
