/** What narrows the exercises: search and a row of equipment toggles. */
import { useSyncExternalStore } from 'react'
import { KIT_GROUPS, type ExerciseFilter } from '../lib/sports'
import type { ExerciseDay, ExerciseHalf } from '../lib/types'
import { ToggleChips } from './chips'

const WIDE = '(min-width: 960px)'
const media = () => (typeof window.matchMedia === 'function' ? window.matchMedia(WIDE) : null)
const watchMedia = (changed: () => void) => {
  const query = media()
  query?.addEventListener('change', changed)
  return () => query?.removeEventListener('change', changed)
}

/** Room for the editor's two panes and dialogs beside it. */
export const useWide = () => useSyncExternalStore(watchMedia, () => !!media()?.matches)

export const DAYS: readonly ExerciseDay[] = ['Push', 'Pull', 'Legs', 'Core']
export const HALVES: readonly ExerciseHalf[] = ['Upper', 'Lower', 'Core']

export function ExerciseFilters<T extends ExerciseFilter>({
  value,
  onChange,
}: {
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="ex-filters">
      <input
        className="sp-input ex-search"
        type="search"
        aria-label="Search exercises"
        placeholder="Search"
        value={value.text}
        onChange={(e) => onChange({ ...value, text: e.target.value })}
      />
      <ToggleChips
        label="Equipment"
        options={KIT_GROUPS}
        selected={[...value.kits]}
        onToggle={(kit) =>
          onChange({
            ...value,
            kits: value.kits.includes(kit)
              ? value.kits.filter((k) => k !== kit)
              : [...value.kits, kit],
          })
        }
      />
    </div>
  )
}
