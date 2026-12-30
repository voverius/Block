import { useState } from 'react'
import { leaveFor, useAccount } from '../app'
import { switchTo } from '../data/session'
import { person, type Person } from '../lib/person'
import { Avatar } from './Avatar'
import { Button, Dialog } from './controls'

const QUESTION = 'Who is using Block?'

/** One button per person of this address. */
function People({
  people,
  going,
  onPick,
}: {
  people: Person[]
  /** The one being switched to. */
  going?: string
  onPick: (p: Person) => void
}) {
  return people.map((p) => (
    <Button
      key={p.id}
      icon={<Avatar person={p} />}
      pending={going === p.id}
      disabled={!!going}
      onClick={() => onPick(p)}
    >
      {p.name}
    </Button>
  ))
}

/**
 * Full screen, before anyone's data shows and without a way around it. One button may be all
 * there is, when the person this device knew is no longer on the server.
 */
export function Chooser({ people }: { people: Person[] }) {
  // Someone added again under a new id is among the buttons: nothing to explain.
  const gone = person && !people.some((p) => p.id === person?.id || p.name === person?.name)
  return (
    <main className="dg">
      <h1 className="dg-title">{QUESTION}</h1>
      {gone && <p className="dg-sub">{person?.name} is no longer on this server.</p>}
      <div className="dg-people">
        <People people={people} onPick={switchTo} />
        {!people.length && (
          <Button icon={<Avatar person={null} />} onClick={() => switchTo('single')}>
            The owner
          </Button>
        )}
      </div>
    </main>
  )
}

/** The same choice over the running app, which goes on under it: cancelling changes nothing. */
export function SwitchPerson({ onClose }: { onClose: () => void }) {
  const { people, person: now } = useAccount()
  const [going, setGoing] = useState<string>()
  const pick = (next: Person) => {
    if (next.id === now?.id) return onClose()
    setGoing(next.id)
    void leaveFor(next).then(() => setGoing(undefined))
  }
  return (
    <Dialog title={QUESTION} size="confirm" onClose={() => !going && onClose()}>
      <div className="dg-people">
        <People people={people} going={going} onPick={pick} />
      </div>
    </Dialog>
  )
}
