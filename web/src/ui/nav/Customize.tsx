import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { saveSettings, useSettings } from '../../data/settings'
import {
  addGroup,
  barGroups,
  editGroup,
  fullNav,
  hideItem,
  homeOfItem,
  isNoNav,
  itemOfHome,
  LIBRARY_PARTS,
  NO_NAV,
  phoneOnly,
  placeGroup,
  placeItem,
  removeGroup,
  showItem,
  shownGroups,
  stepItem,
  type NavLayout,
} from '../../lib/nav'
import { isOwner } from '../../lib/person'
import { homeOn } from '../../lib/settings'
import { DataGate } from '../DataGate'
import { Button, Dialog, IconButton, Select } from '../controls'
import { Folder, GripVertical, House, ListChecks, Plus, Trash2, Undo2, X } from '../icons'
import { DragGhost, usePointerDrag } from '../pointerDrag'
import { SpaceAvatar } from '../Sidebar'
import { GROUP_ICONS, groupLook, useNavItems } from './useNav'

const HIDDEN = '-'
/** Where a drag would land: before an item or group, or at the end (null). */
type Drop = { zone: string; before: string | null }
const newId = () => `g-${crypto.randomUUID().slice(0, 8)}`

/** Arranging the navigation: a panel beside the rail, a page of its own on phones. */
export function Customize({ mobile, onClose }: { mobile: boolean; onClose: () => void }) {
  if (mobile) {
    return (
      <Dialog title="Customize" cancelLabel="Done" onClose={onClose} className="nv-dialog">
        <DataGate full>
          <Editor on />
        </DataGate>
      </Dialog>
    )
  }
  return (
    <section
      className="side-wrap nv-panel"
      aria-label="Customize"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) onClose()
      }}
    >
      <header className="nv-head">
        <h2>Customize</h2>
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </header>
      <div className="nv-scroll">
        <DataGate full>
          <Editor on={false} />
        </DataGate>
      </div>
    </section>
  )
}

/** Desktop and phone are arranged apart; it opens on the one in use. */
function Editor({ on }: { on: boolean }) {
  const [phone, setPhone] = useState(on)
  return (
    <>
      <div className="seg-tabs nv-tabs" role="radiogroup" aria-label="Arrange">
        {[false, true].map((v) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={phone === v}
            className={`tbtn${phone === v ? ' on' : ''}`}
            onClick={() => setPhone(v)}
          >
            {v ? 'Phone' : 'Desktop'}
          </button>
        ))}
      </div>
      <Arrange key={String(phone)} phone={phone} />
    </>
  )
}

function Arrange({ phone }: { phone: boolean }) {
  const settings = useSettings()
  const stored = phone ? settings.navPhone : settings.nav
  const home = homeOn(settings, phone)
  const { places, may: has, entry } = useNavItems()
  // What only phones have is kept where it is, but not offered for the desktop.
  const may = (item: string) => has(item) && (phone || !phoneOnly(item))
  // Ahead of the stored one while a save is on its way.
  const [draft, setDraft] = useState<NavLayout | null>(null)
  useEffect(() => setDraft(null), [stored])
  const now = draft ?? stored
  // The phone starts from the desktop's, and follows it until something is moved here.
  const nav = fullNav(phone && isNoNav(now) ? settings.nav : now, isOwner)
  const [undo, setUndo] = useState<NavLayout[]>([])
  const [picking, setPicking] = useState<string | null>(null)
  const [drop, setDrop] = useState<Drop | null>(null)
  const root = useRef<HTMLDivElement>(null)

  const write = (next: NavLayout) => {
    setDraft(next)
    const back = () => setDraft(null)
    saveSettings(phone ? { navPhone: next } : { nav: next }).then((saved) => saved ?? back(), back)
  }
  const save = (next: NavLayout) => {
    if (next === nav) return
    setUndo((u) => [...u.slice(-49), now])
    write(next)
  }

  // A group of nothing but pages that are not here (the Desk where there is none) stays unseen.
  const zones = nav.groups
    .filter((g) => !g.items.length || g.items.some(may))
    .map((g) => ({ ...g, items: g.items.filter(may) }))
  const inBar = barGroups(shownGroups(nav, may), itemOfHome(home))
  const lastInBar = inBar.at(-1)?.id
  const shown = new Set(nav.groups.flatMap((g) => g.items))
  const out = [
    ...nav.hidden,
    ...LIBRARY_PARTS.filter((p) => !shown.has(p)),
    // Taken out of the way by its parts, and still to be had.
    ...(shown.has('library') || nav.hidden.includes('library') ? [] : ['library']),
  ].filter(may)

  const findDrop = (id: string, y: number, x: number) => {
    const zone = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-zone]')
    if (!zone || !root.current?.contains(zone)) return setDrop(null)
    const name = zone.dataset.zone!
    const past = (el: Element) => {
      const r = el.getBoundingClientRect()
      return y > r.top + r.height / 2
    }
    if (id.startsWith('g:')) {
      if (name === HIDDEN) return setDrop(null)
      const next = zones[zones.findIndex((g) => g.id === name) + 1]
      return setDrop({ zone: 'groups', before: past(zone) ? (next?.id ?? null) : name })
    }
    const before = [...zone.querySelectorAll<HTMLElement>('[data-item]')].find((el) => !past(el))
    setDrop({ zone: name, before: name === HIDDEN ? null : (before?.dataset.item ?? null) })
  }
  const { drag, source } = usePointerDrag({
    onMove: (id, x, y) => findDrop(id, y, x),
    onCancel: () => setDrop(null),
    onDrop: (id) => {
      const key = id.slice(2)
      setDrop(null)
      if (!drop) return
      if (id.startsWith('g:')) save(placeGroup(nav, key, drop.before))
      else if (drop.zone !== HIDDEN) save(placeItem(nav, key, drop.zone, drop.before))
      else if (shown.has(key)) save(hideItem(nav, key))
    },
  })

  /** Keeps the focus on the grip that the keys moved. */
  const refocus = (id: string) =>
    requestAnimationFrame(() =>
      root.current?.querySelector<HTMLElement>(`[data-grip="${CSS.escape(id)}"]`)?.focus(),
    )
  const keys = (id: string) => (e: KeyboardEvent) => {
    const by = ({ ArrowUp: -1, ArrowDown: 1 } as const)[e.key as 'ArrowUp' | 'ArrowDown']
    if (!by) return
    e.preventDefault()
    const key = id.slice(2)
    if (id.startsWith('i:')) save(stepItem(nav, key, by, may))
    else {
      const i = zones.findIndex((g) => g.id === key)
      if (!zones[i + by]) return
      save(placeGroup(nav, key, zones[by < 0 ? i - 1 : i + 2]?.id ?? null))
    }
    refocus(id)
  }
  const grip = (id: string, label: string) => (
    <button
      type="button"
      className="nv-grip"
      data-grip={id}
      aria-label={`Move ${label}, with the up and down keys`}
      onKeyDown={keys(id)}
      {...source(id, label, '.nv-grip', true)}
    >
      <GripVertical size={16} />
    </button>
  )

  const row = (key: string, zone: string, last: boolean) => {
    const e = entry(key)
    const opens = homeOfItem(key)
    const cls =
      `nv-row${drag?.id === `i:${key}` ? ' moving' : ''}` +
      `${drop?.zone === zone && zone !== HIDDEN && drop.before === key ? ' before' : ''}` +
      `${drop?.zone === zone && zone !== HIDDEN && !drop.before && last ? ' after' : ''}`
    return (
      <li key={key} className={cls} data-item={key}>
        {grip(`i:${key}`, e.label)}
        <span className="nv-ico">{e.icon(16)}</span>
        <span className="nv-name">{e.label}</span>
        {zone === HIDDEN ? (
          <IconButton
            label={`Show ${e.label}`}
            icon={<Plus size={16} />}
            onClick={() => save(showItem(nav, key, newId()))}
          />
        ) : (
          <>
            {opens && (
              <IconButton
                label={`Open Block with ${e.label}`}
                icon={<House size={16} />}
                className={home === opens ? 'nv-on' : undefined}
                aria-pressed={home === opens}
                onClick={() => void saveSettings(phone ? { homePhone: opens } : { home: opens })}
              />
            )}
            <IconButton
              label={`Hide ${e.label}`}
              icon={<X size={16} />}
              onClick={() => save(hideItem(nav, key))}
            />
          </>
        )}
      </li>
    )
  }

  const unpinned = places.filter((p) => !shown.has(`loc:${p.id}`))
  return (
    <div className="nv" ref={root}>
      <p className="nv-hint">
        Drag to move. The house marks the page {phone ? 'the phone' : 'the desktop'} opens with.
        {phone && isNoNav(now) && ' Until you change something here, it follows the desktop.'}
      </p>
      <div className="nv-tools">
        <Button
          variant="ghost"
          icon={<Undo2 size={14} />}
          disabled={!undo.length}
          onClick={() => {
            write(undo.at(-1)!)
            setUndo(undo.slice(0, -1))
          }}
        >
          Undo
        </Button>
        <Button
          variant="ghost"
          disabled={isNoNav(now) && !(phone && settings.homePhone)}
          onClick={() => {
            if (!isNoNav(now)) save(NO_NAV)
            if (phone && settings.homePhone) void saveSettings({ homePhone: '' })
          }}
        >
          {phone ? 'Same as desktop' : 'Start over'}
        </Button>
      </div>
      {zones.map((g) => {
        const look = groupLook(g, g.items[0] ? entry(g.items[0]) : undefined)
        const over = drop?.zone === g.id
        return (
          <div key={g.id}>
            <section
              className={
                `nv-zone${over ? ' over' : ''}${drag?.id === `g:${g.id}` ? ' moving' : ''}` +
                `${drop?.zone === 'groups' && drop.before === g.id ? ' before' : ''}`
              }
              data-zone={g.id}
              aria-label={look.label}
            >
              <header>
                {grip(`g:${g.id}`, look.label)}
                <IconButton
                  label={`Icon of ${look.label}`}
                  icon={look.icon(16)}
                  aria-expanded={picking === g.id}
                  onClick={() => setPicking(picking === g.id ? null : g.id)}
                />
                <input
                  key={g.name}
                  id={`nv-${g.id}`}
                  aria-label={`Name of ${look.label}`}
                  placeholder={look.label}
                  defaultValue={g.name}
                  maxLength={40}
                  autoComplete="off"
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return
                    e.preventDefault()
                    e.currentTarget.blur()
                  }}
                  onBlur={(e) => {
                    const name = e.target.value.trim()
                    if (name !== g.name) save(editGroup(nav, g.id, { name }))
                  }}
                />
                <IconButton
                  label={`Delete ${look.label}`}
                  icon={<Trash2 size={16} />}
                  onClick={() => save(removeGroup(nav, g.id))}
                />
              </header>
              {picking === g.id && (
                <div className="nv-icons" role="group" aria-label="Icon">
                  {GROUP_ICONS.map(([k, name, draw]) => (
                    <IconButton
                      key={k}
                      label={name}
                      icon={draw({ size: 16 })}
                      className={g.icon === k ? 'nv-on' : undefined}
                      aria-pressed={g.icon === k}
                      onClick={() => {
                        setPicking(null)
                        save(editGroup(nav, g.id, { icon: k }))
                      }}
                    />
                  ))}
                </div>
              )}
              <ul>{g.items.map((i, n) => row(i, g.id, n === g.items.length - 1))}</ul>
              {!g.items.length && <p className="nv-none">Drag pages here</p>}
            </section>
            {phone && g.id === lastInBar && <p className="nv-edge">The bar ends here</p>}
          </div>
        )
      })}
      {drop?.zone === 'groups' && !drop.before && <div className="nv-end" />}
      <Button
        icon={<Plus size={14} />}
        onClick={() => {
          const id = newId()
          save(addGroup(nav, id, ''))
          setTimeout(() => document.getElementById(`nv-${id}`)?.focus(), 50)
        }}
      >
        New group
      </Button>
      <Select
        label="Pin a space, folder or list"
        hideLabel
        searchable
        placeholder="Pin a space, folder or list"
        value={null}
        options={unpinned.map(({ id, path, kind, container }) => ({
          value: id,
          label: path,
          icon:
            kind === 'space' ? (
              <SpaceAvatar space={container} size={14} />
            ) : kind === 'folder' ? (
              <Folder size={14} aria-hidden />
            ) : (
              <ListChecks size={14} aria-hidden />
            ),
        }))}
        onChange={(id) => save(showItem(nav, `loc:${id}`, newId()))}
      />
      <section
        className={`nv-zone${drop?.zone === HIDDEN ? ' over' : ''}`}
        data-zone={HIDDEN}
        aria-label="Not shown"
      >
        <header>
          <h3>Not shown</h3>
        </header>
        <ul>{out.map((i) => row(i, HIDDEN, false))}</ul>
        {!out.length && <p className="nv-none">Everything is shown</p>}
      </section>
      <DragGhost drag={drag} />
    </div>
  )
}
