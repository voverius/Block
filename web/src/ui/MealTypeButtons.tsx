/** One of a few types of meal, as buttons a thumb finds: on + Food and in the meal form. */
import type { MealPick } from '../lib/food'
import { TYPE_ICONS } from './MealIcon'
import { Star } from './icons'
import './meals.css'

export const typeName = (pick: MealPick) => (pick === 'Snack' ? 'Snacks' : pick)

export function TypeGlyph({ type, size = 18 }: { type: MealPick; size?: number }) {
  const Icon = type === 'Usual' ? Star : TYPE_ICONS[type]
  return <Icon className={`ml-glyph mt-${type}`} size={size} aria-hidden="true" />
}

export function MealTypeButtons<T extends MealPick>({
  label,
  options,
  value,
  onPick,
}: {
  label: string
  options: readonly T[]
  value: T
  onPick: (type: T) => void
}) {
  return (
    <div className="ml-types" role="group" aria-label={label}>
      {options.map((type) => (
        <button
          key={type}
          type="button"
          className={`ml-type mt-${type}`}
          aria-pressed={type === value}
          onClick={() => onPick(type)}
        >
          <TypeGlyph type={type} size={22} />
          {typeName(type)}
        </button>
      ))}
    </div>
  )
}
