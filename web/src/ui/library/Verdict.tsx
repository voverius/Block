import { library, withUndo } from '../../data/library'
import { IconButton } from '../controls'
import { Check, X } from '../icons'

/** The two answers to a recommendation; either one takes it off the list. */
export function Verdict({ id, name }: { id: string; name: string }) {
  const now = () => Date.now()
  return (
    <>
      <IconButton
        className="lb-yes"
        label={`I got ${name}`}
        icon={<Check size={16} />}
        onClick={() => void withUndo('Marked as got', library.mark(id, { got_at: now() }))}
      />
      <IconButton
        className="lb-no"
        label={`${name} is not for me`}
        icon={<X size={16} />}
        onClick={() =>
          void withUndo('Marked as not for me', library.mark(id, { dismissed_at: now() }))
        }
      />
    </>
  )
}
