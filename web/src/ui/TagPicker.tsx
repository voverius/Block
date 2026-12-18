import { useState } from 'react'
import { store } from '../data/store'
import type { Tag } from '../lib/types'
import { Popover } from './Popover'
import { Check } from './icons'

export const TAG_COLORS = [
  '#d2335d',
  '#e16b16',
  '#d9a400',
  '#2c8c5e',
  '#12a594',
  '#3d7fe0',
  '#6347ea',
  '#87909e',
]

export const tagStyle = (t: Tag) => ({
  background: t.color_bg ?? '#2a2a2a',
  color: t.color_fg ?? '#eee',
})

interface Props {
  itemId: string
  tags: Tag[]
  attached: Set<string>
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function TagPicker({ itemId, tags, attached, open, onOpenChange }: Props) {
  const [q, setQ] = useState('')
  const [color, setColor] = useState<string | null>(null)
  const name = q.trim()
  const shown = tags.filter((t) => t.name.toLowerCase().includes(name.toLowerCase()))
  const exact = tags.some((t) => t.name.toLowerCase() === name.toLowerCase())
  const toggle = (t: Tag) =>
    void (attached.has(t.id) ? store.removeTag(itemId, t.id) : store.addTag(itemId, t.name))
  const create = async () => {
    if (!name || exact) return
    await store.addTag(itemId, name)
    if (color) {
      const t = await store.db.tags.where('name').equals(name).first()
      if (t) await store.update('tags', t.id, { color_bg: color, color_fg: '#ffffff' })
    }
    setQ('')
  }
  return (
    <span className="tag-picker">
      <button
        type="button"
        className="prop-btn"
        aria-label="Tags"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
      >
        <span className="muted">{attached.size === 0 ? 'Empty' : '+'}</span>
      </button>
      {open && (
        <Popover label="Choose tags" className="tag-pop" onClose={() => onOpenChange(false)}>
          <input
            autoFocus
            aria-label="Search or create tag"
            placeholder="Search or create tag"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              const hit = shown[0]
              if (name && !exact) void create()
              else if (hit) toggle(hit)
            }}
          />
          <div role="listbox" aria-label="Tags" aria-multiselectable="true">
            {shown.map((t) => (
              <div key={t.id} className="pop-row tag-row">
                <button
                  type="button"
                  role="option"
                  aria-selected={attached.has(t.id)}
                  className="tag-name"
                  onClick={() => toggle(t)}
                >
                  <span className="chip" style={tagStyle(t)}>
                    {t.name}
                  </span>
                  {attached.has(t.id) && <Check size={14} className="check" />}
                </button>
                <span className="swatches small-sw">
                  {TAG_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="swatch"
                      style={{ background: c }}
                      aria-label={`Colour ${t.name} ${c}`}
                      aria-pressed={t.color_bg === c}
                      onClick={() =>
                        void store.update('tags', t.id, { color_bg: c, color_fg: '#ffffff' })
                      }
                    />
                  ))}
                </span>
              </div>
            ))}
            {name && !exact && (
              <div className="tag-create">
                <button type="button" className="pop-row" onClick={() => void create()}>
                  Create tag “{name}”
                </button>
                <span className="swatches small-sw">
                  {TAG_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className="swatch"
                      style={{ background: c }}
                      aria-label={`New tag colour ${c}`}
                      aria-pressed={color === c}
                      onClick={() => setColor(color === c ? null : c)}
                    />
                  ))}
                </span>
              </div>
            )}
          </div>
        </Popover>
      )}
    </span>
  )
}
