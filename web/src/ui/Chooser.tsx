import { switchTo } from '../data/session'
import type { Person } from '../lib/person'
import { Button } from './controls'

/** Full screen, before anyone's data shows: one button per person of this address. */
export function Chooser({ people }: { people: Person[] }) {
  return (
    <main className="dg">
      <h1 className="dg-title">Who is using Block?</h1>
      <div className="dg-people">
        {people.map((p) => (
          <Button key={p.id} onClick={() => switchTo(p)}>
            {p.name}
          </Button>
        ))}
      </div>
    </main>
  )
}
