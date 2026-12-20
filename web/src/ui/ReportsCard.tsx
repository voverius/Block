import { useMemo, useRef, useState } from 'react'
import { toggleIn } from '../lib/persist'
import { toCsv } from '../lib/csv'
import { formatDuration } from '../lib/format'
import { exportRows, type CardData, type CardKind, type CardRow } from '../lib/reportCards'
import type { Container } from '../lib/types'
import { IconButton, Menu } from './controls'
import { SpaceAvatar } from './Sidebar'
import { Caret, Ellipsis, Folder } from './icons'

export function downloadCsv(name: string, rows: (string | number)[][]) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export const CSV_HEAD = ['Level', 'Name', 'Path', 'Tracked', 'Hours']

/** CSV rows of a card: its visible rows and the Total. */
export function cardCsv(out: CardData, isOpen: (id: string) => boolean): (string | number)[][] {
  return [
    ...exportRows(out.rows, isOpen),
    [0, 'Total', '', formatDuration(out.trackedMs), Math.round(out.trackedMs / 36_000) / 100],
  ]
}

/**
 * One fixed-size dashboard card (screens §5): a title and `…`, the Tracked caption, rows that
 * scroll inside the card and the Total pinned at the bottom.
 */
export function ReportsCard({
  id,
  title,
  kind,
  out,
  open,
  onOpen,
  containers,
  onExport,
  onChange,
  onRemove,
}: {
  id: string
  title: string
  kind: CardKind
  out: CardData
  open: string[]
  onOpen: (ids: string[]) => void
  containers: Container[]
  onExport: () => void
  onChange: (anchor: HTMLElement) => void
  onRemove: () => void
}) {
  const [menu, setMenu] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  const openSet = useMemo(() => new Set(open), [open])
  const spaces = useMemo(() => new Map(containers.map((c) => [c.id, c])), [containers])
  const toggle = (rowId: string) => onOpen(toggleIn(open, rowId))

  const renderRow = (r: CardRow, depth: number) => {
    const can = r.children.length > 0
    const isOpen = can && openSet.has(r.id)
    const space = r.spaceId ? spaces.get(r.spaceId) : undefined
    return (
      <li key={r.id}>
        <div
          className={`rp-row${can ? ' can' : ''}`}
          style={{ paddingLeft: `calc(var(--cell-pad-x) + ${depth} * var(--subtask-indent))` }}
          onClick={can ? () => toggle(r.id) : undefined}
        >
          {r.kind === 'space' && space ? (
            <SpaceAvatar space={space} size={20} />
          ) : r.kind === 'folder' ? (
            <Folder size={14} className="rp-ico" aria-hidden />
          ) : r.kind === 'list' ? (
            <span
              className="rp-dot"
              style={r.color ? { background: r.color } : undefined}
              aria-hidden
            />
          ) : null}
          <span className="rp-name">
            <span className="rp-title">{r.name}</span>
            {r.path && <span className="rp-path">{r.path}</span>}
          </span>
          <span className="rp-time">{formatDuration(r.trackedMs)}</span>
          <span className="rp-chev">
            {can && (
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${r.name}`}
                title={`${isOpen ? 'Collapse' : 'Expand'} ${r.name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  toggle(r.id)
                }}
              >
                <Caret open={isOpen} size={9} />
              </button>
            )}
          </span>
        </div>
        {isOpen && <ul>{r.children.map((c) => renderRow(c, depth + 1))}</ul>}
      </li>
    )
  }

  return (
    <section
      className={`rp-card k-${kind}${out.rows.length ? '' : ' empty'}`}
      aria-label={title}
      data-card={id}
    >
      <header className="rp-head">
        <h3 className="rp-h" title={title}>
          {title}
        </h3>
        <IconButton
          ref={more}
          label="Card menu"
          icon={<Ellipsis size={16} />}
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        />
        {menu && (
          <Menu
            label="Card menu"
            anchor={more}
            onClose={() => setMenu(false)}
            items={[
              { label: 'Export CSV', onClick: onExport },
              { label: 'Change period…', onClick: () => more.current && onChange(more.current) },
              { label: 'Remove period', danger: true, onClick: onRemove },
            ]}
          />
        )}
      </header>
      {out.rows.length === 0 ? (
        <p className="rp-empty">No time tracked</p>
      ) : (
        <>
          <div className="rp-cap" aria-hidden>
            Tracked
          </div>
          <ul className="rp-rows">{out.rows.map((r) => renderRow(r, 0))}</ul>
        </>
      )}
      <footer className="rp-total">
        <span>Total</span>
        <span className="rp-time">{formatDuration(out.trackedMs)}</span>
      </footer>
    </section>
  )
}
