/** A row of filter chips to switch on and off; the caller decides how many may be on. */
export function ToggleChips<T extends string>({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string
  options: readonly T[]
  selected: readonly T[]
  onToggle: (value: T) => void
}) {
  return (
    <div className="chips tg-chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={o}
          type="button"
          className={selected.includes(o) ? 'chip pick on' : 'chip pick'}
          aria-pressed={selected.includes(o)}
          onClick={() => onToggle(o)}
        >
          {o}
        </button>
      ))}
    </div>
  )
}
