import { useMemo, useState, type ReactNode } from 'react'
import { useContainers } from '../app'
import { store } from '../data/store'
import { makeActions } from '../data/actions'
import { containerLabel, liveContainerIds } from '../lib/tree'
import type { Container, Item } from '../lib/types'
import { ContextMenu, Picker, TextPopover, type MenuItem } from './ContextMenu'

const actions = makeActions(store)

export const itemLink = (id: string) => `${window.location.origin}/?task=${id}`

/** Hook for the module that owns reminders: listen for this event and set `detail.handled`. */
export const REMIND_EVENT = 'block:remind'

type Mode = { kind: 'menu' | 'rename' | 'move'; x: number; y: number; item: Item }

const copy = (text: string) => { void navigator.clipboard?.writeText(text) }

/** Right-click and "..." menu for a task, shared by the calendar, panel and list. */
export function useItemMenu(onNotice: (m: string) => void): {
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

  const remind = (item: Item) => {
    const ev = new CustomEvent(REMIND_EVENT, { detail: { itemId: item.id, handled: false } })
    window.dispatchEvent(ev)
    if (!(ev.detail as { handled: boolean }).handled) onNotice('Reminders are not available yet.')
  }

  let node: ReactNode = null
  if (mode?.kind === 'menu') {
    const { item, x, y } = mode
    const items: MenuItem[] = [
      { label: 'Rename', onClick: () => setMode({ ...mode, kind: 'rename' }) },
      { label: 'Move to…', onClick: () => setMode({ ...mode, kind: 'move' }) },
      { label: 'Duplicate', onClick: () => void actions.duplicateItem(item.id) },
      { label: 'Remind me', onClick: () => remind(item) },
      { label: 'Unschedule', disabled: item.start_at === null && item.due_at === null, sep: true,
        onClick: () => void actions.unschedule(item.id) },
      { label: 'Archive', onClick: () => void actions.archiveItem(item.id) },
      { label: 'Delete', danger: true, onClick: () => void actions.deleteItem(item.id) },
    ]
    node = (
      <ContextMenu x={x} y={y} items={items} onClose={close} chips={[
        { label: 'Copy link', onClick: () => copy(itemLink(item.id)) },
        { label: 'Copy ID', onClick: () => copy(item.id) },
      ]} />
    )
  } else if (mode?.kind === 'rename') {
    node = (
      <TextPopover x={mode.x} y={mode.y} title="Rename task" initial={mode.item.name}
        confirm="Rename" onClose={close}
        onSubmit={(v) => void actions.renameItem(mode.item.id, v)} />
    )
  } else if (mode?.kind === 'move') {
    node = (
      <Picker<Container> x={mode.x} y={mode.y} title="Move to" options={targets}
        label={(c) => containerLabel(targets, c.id)} dot={(c) => c.color ?? undefined}
        onClose={close} onPick={(c) => void actions.moveItem(mode.item.id, c.id)} />
    )
  }
  return { open: (item, x, y) => setMode({ kind: 'menu', x, y, item }), node }
}
