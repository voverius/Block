import { switchTo } from '../data/session'
import { person, type Person } from '../lib/person'
import { Avatar } from './Avatar'
import { Button } from './controls'

/**
 * Full screen, before anyone's data shows and without a way around it. One button may be all
 * there is, when the person this device knew is no longer on the server.
 */
export function Chooser({ people }: { people: Person[] }) {
  // Someone added again under a new id is among the buttons: nothing to explain.
  const gone = person && !people.some((p) => p.id === person?.id || p.name === person?.name)
  return (
    <main className="dg">
      <h1 className="dg-title">Who is using Block?</h1>
      {gone && <p className="dg-sub">{person?.name} is no longer on this server.</p>}
      <div className="dg-people">
        {people.map((p) => (
          <Button key={p.id} icon={<Avatar person={p} />} onClick={() => switchTo(p)}>
            {p.name}
          </Button>
        ))}
        {!people.length && (
          <Button icon={<Avatar person={null} />} onClick={() => switchTo('single')}>
            The owner
          </Button>
        )}
      </div>
    </main>
  )
}
