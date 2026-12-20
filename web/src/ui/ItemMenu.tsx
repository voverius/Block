import { useState, type ReactNode } from 'react'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import type { Item } from '../lib/types'
import { openReminders } from './ReminderDialog'
import { copyText } from '../lib/copy'
import { ContextMenu, TextPopover, type MenuItem } from './ContextMenu'
import { ListPick } from './SlashPickers'
import {
  Archive,
  Bell,
  CalendarX,
  Copy,
  ExternalLink,
  FolderInput,
  Hash,
  Link,
  Pencil,
  Trash2,
} from 'lucide-react'

const actions = makeActions(store)

/** Shows a short line in the app's notice area (App listens). */
export const NOTICE_EVENT = 'block:notice'

export const itemLink = (id: string) => `${window.location.origin}/?task=${id}`

type Mode = {
  kind: 'menu' | 'rename' | 'move'
  x: number
  y: number
  item: Item
  /** Entries a view adds at the top (the list's Add subtask and Change parent). */
  extra?: MenuItem[]
}

/** Copies and says so in the app's notice line. */
const copy = (text: string, what: string) => {
  void copyText(text).then((ok) =>
    window.dispatchEvent(
      new CustomEvent(NOTICE_EVENT, {
        detail: ok ? `${what} copied` : `Couldn't copy the ${what}`,
      }),
    ),
  )
}

/** Right-click and "..." menu for a task, shared by the calendar, panel and list. */
export function useItemMenu(): {
  open: (item: Item, x: number, y: number, extra?: MenuItem[]) => void
  node: ReactNode
} {
  const [mode, setMode] = useState<Mode | null>(null)
  const close = () => setMode(null)

  const remind = (item: Item) => openReminders(item.id)

  let node: ReactNode = null
  if (mode?.kind === 'menu') {
    const { item, x, y } = mode
    const items: MenuItem[] = [
      ...(mode.extra ?? []),
      {
        label: 'Rename',
        sep: !!mode.extra?.length,
        icon: <Pencil size={14} />,
        onClick: () => setMode({ ...mode, kind: 'rename' }),
      },
      {
        label: 'Move to…',
        icon: <FolderInput size={14} />,
        onClick: () => setMode({ ...mode, kind: 'move' }),
      },
      {
        label: 'Duplicate',
        icon: <Copy size={14} />,
        onClick: () => void actions.duplicateItem(item.id),
      },
      { label: 'Remind me', icon: <Bell size={14} />, onClick: () => remind(item) },
      // Unschedule only where there is something to unschedule.
      ...(item.start_at === null && item.due_at === null
        ? []
        : [
            {
              label: 'Unschedule',
              icon: <CalendarX size={14} />,
              onClick: () => void actions.unschedule(item.id),
            },
          ]),
      // Link actions are ordinary one-line entries (no tile strip above the menu).
      {
        label: 'Copy link',
        icon: <Link size={14} />,
        sep: true,
        onClick: () => copy(itemLink(item.id), 'Link'),
      },
      { label: 'Copy ID', icon: <Hash size={14} />, onClick: () => copy(item.id, 'ID') },
      {
        label: 'Open in new tab',
        icon: <ExternalLink size={14} />,
        onClick: () => window.open(itemLink(item.id), '_blank', 'noopener'),
      },
      {
        label: 'Archive',
        icon: <Archive size={14} />,
        sep: true,
        onClick: () => void actions.archiveItem(item.id),
      },
      {
        label: 'Delete',
        icon: <Trash2 size={14} />,
        danger: true,
        onClick: () => void actions.deleteItem(item.id),
      },
    ]
    node = <ContextMenu x={x} y={y} items={items} onClose={close} />
  } else if (mode?.kind === 'rename') {
    node = (
      <TextPopover
        x={mode.x}
        y={mode.y}
        title="Rename task"
        initial={mode.item.name}
        confirm="Rename"
        onClose={close}
        onSubmit={(v) => void actions.renameItem(mode.item.id, v)}
      />
    )
  } else if (mode?.kind === 'move') {
    const { item } = mode
    node = (
      <span className="lv-pick-anchor" style={{ left: mode.x, top: mode.y }}>
        <ListPick
          current={item.container_id}
          onClose={close}
          onPick={(id) => {
            close()
            void actions.moveItem(item.id, id)
          }}
        />
      </span>
    )
  }
  return { open: (item, x, y, extra) => setMode({ kind: 'menu', x, y, item, extra }), node }
}
