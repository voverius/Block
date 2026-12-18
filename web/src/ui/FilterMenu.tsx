import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useContainers } from '../app'
import { NO_FILTERS, type ViewFilters } from '../lib/filters'
import { STATUSES } from '../lib/status'
import { buildContainerTree, type ContainerNode } from '../lib/tree'
import type { Status } from '../lib/types'
import { useEscape } from './ContextMenu'
import { Check, ChevronDown, Folder, ListChecks, StatusIcon, Trash2 } from './icons'
import { SpaceAvatar } from './Sidebar'

interface Props {
  value: ViewFilters
  onChange: (f: ViewFilters) => void
  anchor: DOMRect
  onClose: () => void
}

/** ClickUp's filter popover: "Location/List is …" AND "Status is …", saved with the view. */
export function FilterMenu({ value, onChange, anchor, onClose }: Props) {
  const containers = useContainers()
  const box = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<'lists' | 'statuses' | null>(null)
  const [pos, setPos] = useState({ left: 0, top: anchor.bottom + 6 })
  useEscape(onClose)
  useLayoutEffect(() => {
    const w = box.current?.offsetWidth ?? 460
    setPos({
      left: Math.max(8, Math.min(anchor.right - w, window.innerWidth - w - 8)),
      top: anchor.bottom + 6,
    })
  }, [anchor])
  useLayoutEffect(() => {
    const down = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose()
    }
    document.addEventListener('mousedown', down, true)
    return () => document.removeEventListener('mousedown', down, true)
  }, [onClose])

  const tree = buildContainerTree(containers, false)
  const lists = value.lists ?? []
  const statuses = value.statuses ?? []
  const toggle = <T,>(arr: T[], v: T) =>
    arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]
  const setLists = (l: string[]) => onChange({ ...value, lists: l.length ? l : null })
  const setStatuses = (s: Status[]) => onChange({ ...value, statuses: s.length ? s : null })
  const node = (n: ContainerNode, depth: number): ReactNode => {
    const c = n.container
    const on = lists.includes(c.id)
    return (
      <div key={c.id}>
        <button
          type="button"
          className="pop-row"
          role="option"
          aria-selected={on}
          style={{ paddingLeft: 8 + depth * 16 }}
          onClick={() => setLists(toggle(lists, c.id))}
        >
          {depth === 0 ? (
            <SpaceAvatar space={c} size={16} />
          ) : n.children.length ? (
            <Folder size={14} />
          ) : (
            <ListChecks size={14} />
          )}
          <span className="grow">{c.name}</span>
          {on && <Check size={14} className="check" />}
        </button>
        {n.children.map((k) => node(k, depth + 1))}
      </div>
    )
  }

  return (
    <div ref={box} className="cm filter-pop" role="dialog" aria-label="Filters" style={pos}>
      <div className="fp-head">Filters</div>
      <div className="fp-row">
        <span className="fp-where">Where</span>
        <span className="fp-field">Location/List</span>
        <span className="fp-op">Is</span>
        <span className="fp-val-wrap">
          <button
            className="fp-val"
            aria-expanded={open === 'lists'}
            onClick={() => setOpen(open === 'lists' ? null : 'lists')}
          >
            <span>
              {lists.length
                ? `${lists.length} location${lists.length > 1 ? 's' : ''}`
                : 'Any location'}
            </span>
            <ChevronDown size={14} />
          </button>
          {open === 'lists' && (
            <div className="fp-list" role="listbox" aria-multiselectable>
              {tree.map((n) => node(n, 0))}
            </div>
          )}
        </span>
        <button className="fp-del" aria-label="Remove location filter" onClick={() => setLists([])}>
          <Trash2 size={14} />
        </button>
      </div>
      <div className="fp-row">
        <span className="fp-where">AND</span>
        <span className="fp-field">Status</span>
        <span className="fp-op">Is</span>
        <span className="fp-val-wrap">
          <button
            className="fp-val"
            aria-expanded={open === 'statuses'}
            onClick={() => setOpen(open === 'statuses' ? null : 'statuses')}
          >
            <span>
              {statuses.length
                ? `${statuses.length} status${statuses.length > 1 ? 'es' : ''}`
                : 'Any status'}
            </span>
            <ChevronDown size={14} />
          </button>
          {open === 'statuses' && (
            <div className="fp-list" role="listbox" aria-multiselectable>
              {STATUSES.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className="pop-row"
                  role="option"
                  aria-selected={statuses.includes(s.key)}
                  onClick={() => setStatuses(toggle(statuses, s.key))}
                >
                  <StatusIcon status={s.key} size={14} />
                  <span className="grow">{s.label}</span>
                  {statuses.includes(s.key) && <Check size={14} className="check" />}
                </button>
              ))}
            </div>
          )}
        </span>
        <button
          className="fp-del"
          aria-label="Remove status filter"
          onClick={() => setStatuses([])}
        >
          <Trash2 size={14} />
        </button>
      </div>
      <div className="fp-foot">
        <button className="fp-clear" onClick={() => onChange(NO_FILTERS)}>
          Clear all
        </button>
      </div>
    </div>
  )
}
