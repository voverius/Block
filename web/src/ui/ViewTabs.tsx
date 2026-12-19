import { ListChecks, SquareKanban } from './icons'
import type { View } from '../lib/types'

interface Props {
  views: View[]
  current: string
  onPick: (id: string) => void
}

/** The tab row of a location with several views, in ClickUp order; it scrolls sideways. */
export function ViewTabs({ views, current, onPick }: Props) {
  return (
    <div className="view-tabs" role="tablist" aria-label="Views">
      {views.map((v) => (
        <button
          key={v.id}
          role="tab"
          aria-selected={v.id === current}
          className={v.id === current ? 'on' : ''}
          onClick={() => onPick(v.id)}
        >
          {v.type === 'board' ? <SquareKanban size={15} /> : <ListChecks size={15} />}
          <span>{v.name}</span>
        </button>
      ))}
    </div>
  )
}
