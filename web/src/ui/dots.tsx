/** More than these do not fit side by side at 44px each on a phone. */
const TAPPABLE = 5

/**
 * A carousel's dots, one a slide; a tap goes to it. Under a finger, too many to be hit only
 * show where one is: the arrows and the swipe turn.
 */
export function Dots({
  count,
  at,
  onPick,
  name,
}: {
  count: number
  at: number
  onPick: (index: number) => void
  /** What a slide is called, for the dot's label: `Lift` gives "Lift 2". */
  name: string
}) {
  if (count > TAPPABLE && globalThis.matchMedia?.('(pointer: coarse)').matches)
    return (
      <div className="dots" role="img" aria-label={`${name} ${at + 1} of ${count}`}>
        {Array.from({ length: count }, (_, i) => (
          <span key={i} aria-current={i === at} />
        ))}
      </div>
    )
  return (
    <div className="dots">
      {Array.from({ length: count }, (_, i) => (
        <button
          key={i}
          type="button"
          aria-label={`${name} ${i + 1}`}
          aria-current={i === at}
          onClick={() => onPick(i)}
        />
      ))}
    </div>
  )
}
