/**
 * The cards of the Sports home, in one, two or three columns, and the mode that moves and hides
 * them. What was arranged is kept in the settings, so it follows to the other devices.
 */
import { useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { useIsMobile } from '../app'
import { saveSettings, useSettings } from '../data/settings'
import {
  canHide,
  hiddenCards,
  hideCard,
  showCard,
  sportsColumns,
  type SportsLayout,
} from '../lib/sportsLayout'
import { Button, IconButton } from './controls'
import { GripVertical, Plus, SlidersHorizontal, X } from './icons'
import { useColumns } from './room'
import { applyDrop, useSortable } from './sortable'
import { GarminNotice } from './GarminRows'
import { SportsTabs } from './sportsNav'

export interface HomeCard {
  id: string
  name: string
  /** Gets whether the cards are being arranged: then nothing on it works or moves. */
  node: (arranging: boolean) => ReactNode
}

const COLUMNS = ['a', 'b', 'c']

/** Where a card was when it was taken, and where on it the pointer held it. */
interface Grab {
  left: number
  top: number
  width: number
  height: number
  x: number
  y: number
}

/** The share of a phone's screen a dragged card may cover, so that its target stays seen. */
const PHONE_SHARE = 0.3

/** The taken card follows the pointer at its own size; smaller on a phone when it is tall. */
function following(grab: Grab, at: { x: number; y: number }, phone: boolean): CSSProperties {
  const scale = phone ? Math.min(1, (window.innerHeight * PHONE_SHARE) / grab.height) : 1
  return {
    left: grab.left + at.x - grab.x,
    top: grab.top + at.y - grab.y,
    width: grab.width,
    height: grab.height,
    transformOrigin: `${grab.x - grab.left}px ${grab.y - grab.top}px`,
    transform: scale < 1 ? `scale(${scale})` : undefined,
  }
}

export function HomeCards({ top, cards }: { top?: ReactNode; cards: HomeCard[] }) {
  const count = useColumns()
  const stored = useSettings().sportsLayout
  const key = JSON.stringify(stored)
  const [draft, setDraft] = useState({ key, layout: stored })
  // A change from another device, or the write of our own arriving, replaces the draft.
  if (draft.key !== key) setDraft({ key, layout: stored })
  const layout = draft.key === key ? draft.layout : stored
  const save = (next: SportsLayout) => {
    setDraft({ key, layout: next })
    void saveSettings({ sportsLayout: next })
  }
  const [arranging, setArranging] = useState(false)
  const columns = sportsColumns(layout, count)
  const lists = Object.fromEntries(columns.map((column, i) => [COLUMNS[i]!, column]))
  const sort = useSortable({
    lists,
    onDrop: (id, drop) => {
      const moved = applyDrop(lists, id, drop)
      save({ ...layout, [count]: columns.map((_, i) => moved[COLUMNS[i]!]!) })
    },
  })
  const phone = useIsMobile()
  const [grab, setGrab] = useState<Grab | null>(null)
  const take = (e: PointerEvent<HTMLElement>) => {
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect()
    setGrab({ left, top, width, height, x: e.clientX, y: e.clientY })
  }
  const drag = grab && sort.drag
  const hidden = hiddenCards(layout)
  const card = (id: string) => cards.find((c) => c.id === id)!
  return (
    <div className={`sp sp-main hi-home${arranging ? ' hi-arranging' : ''}`}>
      <SportsTabs current="overview" />
      <GarminNotice />
      {top}
      <div className="hi-cols" data-columns={count}>
        {columns.map((column, i) => {
          const list = COLUMNS[i]!
          const items: ReactNode[] = column.map((id) => {
            const { name, node } = card(id)
            const lifted = drag && drag.id === id
            return (
              <div
                key={id}
                className={`hi-card${lifted ? ' hi-lifted' : ''}`}
                data-card={id}
                style={lifted ? following(grab, drag, phone) : undefined}
                {...(arranging ? sort.item(id, name) : {})}
                onPointerDownCapture={arranging ? take : undefined}
              >
                {arranging && (
                  <div className="hi-tools">
                    <button className="hi-grip" {...sort.grip(id, name)}>
                      <GripVertical />
                    </button>
                    {canHide(id) && (
                      <IconButton
                        label={`Hide ${name}`}
                        icon={<X />}
                        onClick={() => save(hideCard(layout, id))}
                      />
                    )}
                  </div>
                )}
                <div className="hi-inside" inert={arranging}>
                  {node(arranging)}
                </div>
              </div>
            )
          })
          // The gap: where the taken card would land, or where it came from.
          const from = drag ? column.indexOf(drag.id) : -1
          const at = sort.over ? (sort.over.list === list ? sort.over.index : -1) : from
          if (drag && at >= 0) {
            items.splice(
              at,
              0,
              <div key="gap" className="hi-gap" data-sort-gap style={{ height: grab.height }} />,
            )
          }
          return (
            <div key={i} className="hi-col" {...(arranging ? sort.list(list) : {})}>
              {items}
            </div>
          )
        })}
      </div>
      {arranging && hidden.length > 0 && (
        <div className="hi-hidden" role="group" aria-label="Hidden">
          <span className="sp-label">Hidden</span>
          {hidden.map((id) => (
            <Button key={id} icon={<Plus />} onClick={() => save(showCard(layout, id))}>
              {card(id).name}
            </Button>
          ))}
        </div>
      )}
      <div className={`hi-end${drag ? ' hi-dragging' : ''}`}>
        <Button
          variant={arranging ? 'primary' : 'ghost'}
          icon={arranging ? undefined : <SlidersHorizontal />}
          onClick={() => setArranging(!arranging)}
        >
          {arranging ? 'Done' : 'Arrange'}
        </Button>
      </div>
    </div>
  )
}
