import { useMemo, useState, type ReactNode } from 'react'
import { useContainers } from '../app'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { containerLabel, liveContainerIds } from '../lib/tree'
import type { Container, Item } from '../lib/types'
import { openReminders } from './ReminderDialog'
import { ContextMenu, Picker, TextPopover, type MenuItem } from './ContextMenu'
import { Archive, Bell, CalendarX, Copy, Pencil, Trash2, FolderInput } from 'lucide-react'

const actions = makeActions(store)

export const itemLink = (id: string) => `${window.location.origin}/?task=${id}`

type Mode = { kind: 'menu' | 'rename' | 'move'; x: number; y: number; item: Item }

const copy = (text: string) => {
  void navigator.clipboard?.writeText(text)
}

/** Right-click and "..." menu for a task, shared by the calendar, panel and list. */
export function useItemMenu(): {
  open: (item: Item, x: number, y: number) => void
  node: ReactNode
} {
  const containers = useContainers()
  const [mode, setMode] = useState<Mode | null>(null)
  const close = () => setMode(null)
  const targets = useMemo(() => {
    const ok = liveContainerIds(containers)
    return containers.filter((c) => ok.has(c.id) && !c.archived)
  }, [containers])

  const remind = (item: Item) => openReminders(item.id)

  let node: ReactNode = null
  if (mode?.kind === 'menu') {
    const { item, x, y } = mode
    const items: MenuItem[] = [
      {
        label: 'Rename',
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
      {
        label: 'Unschedule',
        icon: <CalendarX size={14} />,
        sep: true,
        disabled: item.start_at === null && item.due_at === null,
        onClick: () => void actions.unschedule(item.id),
      },
      {
        label: 'Archive',
        icon: <Archive size={14} />,
        onClick: () => void actions.archiveItem(item.id),
      },
      {
        label: 'Delete',
        icon: <Trash2 size={14} />,
        danger: true,
        onClick: () => void actions.deleteItem(item.id),
      },
    ]
    node = (
      <ContextMenu
        x={x}
        y={y}
        items={items}
        onClose={close}
        chips={[
          { label: 'Copy link', onClick: () => copy(itemLink(item.id)) },
          { label: 'Copy ID', onClick: () => copy(item.id) },
          { label: 'New tab', onClick: () => window.open(itemLink(item.id), '_blank', 'noopener') },
        ]}
      />
    )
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
    node = (
      <Picker<Container>
        x={mode.x}
        y={mode.y}
        title="Move to"
        options={targets}
        label={(c) => containerLabel(targets, c.id)}
        dot={(c) => c.color ?? undefined}
        onClose={close}
        onPick={(c) => void actions.moveItem(mode.item.id, c.id)}
      />
    )
  }
  return { open: (item, x, y) => setMode({ kind: 'menu', x, y, item }), node }
}
