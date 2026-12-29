import { useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { db } from '../data/db'
import { store } from '../data/store'
import {
  buildOptionsConfig,
  optionRows,
  optionUsage,
  ratingMax,
  validateRows,
  valueAfterRemoval,
  type OptionRow,
  type OptionSort,
} from '../lib/fields'
import type { FieldDef } from '../lib/types'
import { uuidv7 } from '../lib/uuid'
import { Button, ConfirmDialog, IconButton, Select } from './controls'
import { fieldAuto } from '../data/fieldAuto'
import { canAutoWeek, isWeekAuto } from '../lib/weekField'
import { OptionsEditor } from './FieldsPanelOptions'
import { fpTypeLabel, type FpType } from './FieldsPanelTypes'
import { X } from './icons'

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

const EMOJIS: [string, string][] = [
  ['2b50', 'Star'],
  ['1f50b', 'Battery'],
  ['1f4a4', 'Zzz'],
  ['1f525', 'Fire'],
  ['2764', 'Heart'],
  ['1f44d', 'Thumbs up'],
]
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD']

const glyph = (hex: string) => {
  const n = Number.parseInt(hex, 16)
  return Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
}

/** Rating config: the emoji and maximum, replacing whichever keys an imported one used. */
function ratingConfig(old: unknown, code: string, count: number): Record<string, unknown> {
  const cfg: Record<string, unknown> = { ...obj(old), code_point: code, count }
  if ('end' in cfg) cfg.end = count
  if (cfg.type_config) {
    const inner = { ...obj(cfg.type_config) }
    for (const k of ['end', 'count']) if (k in inner) inner[k] = count
    if ('code_point' in inner) inner.code_point = code
    cfg.type_config = inner
  }
  return cfg
}

interface Props {
  /** The type being created or edited; null for an imported type this panel cannot edit. */
  type: FpType | null
  def: FieldDef | null
  containerId: string | null
  /** Names of the other lists this definition shows on. */
  sharedWith: string[]
  onBack: () => void
  onClose: () => void
  /** After a successful save or create. */
  onSaved: () => void
  onRemove: (def: FieldDef) => void
  onDelete: (def: FieldDef) => void
}

/** The create and edit form of one field: name, type settings, Cancel and Create or Save. */
export function FieldForm({ type, def, containerId, sharedWith, ...act }: Props) {
  const stored = type?.stored ?? def?.type ?? ''
  const cfg = obj(def?.config)
  const [name, setName] = useState(def?.name ?? '')
  const optionType = stored === 'drop_down' || stored === 'labels'
  const multi = stored === 'labels'
  const [rows, setRows] = useState<OptionRow[]>(() =>
    def
      ? optionRows(def)
      : ['Option 1', 'Option 2'].map((label, i) => ({
          id: uuidv7(),
          label,
          color: i ? '#e5484d' : '#1e6fd9',
        })),
  )
  const [sort, setSort] = useState<OptionSort>('manual')
  const [defaults, setDefaults] = useState<string[]>(() => {
    const one = cfg.default_option_id
    const many = cfg.default_option_ids
    return multi && Array.isArray(many) ? many.map(String) : typeof one === 'string' ? [one] : []
  })
  const [code, setCode] = useState(() => {
    const c = cfg.code_point ?? obj(cfg.type_config).code_point
    return typeof c === 'string' && c ? c : '2b50'
  })
  const [count, setCount] = useState(def ? ratingMax(def) : 5)
  const [precision, setPrecision] = useState(Number(cfg.precision ?? 0) || 0)
  const [currency, setCurrency] = useState(
    typeof cfg.currency_type === 'string' ? cfg.currency_type : 'EUR',
  )
  const [pending, setPending] = useState(false)
  const [ask, setAsk] = useState<{ removed: string[]; total: number } | null>(null)
  const [auto, setAuto] = useState(def ? isWeekAuto(def) : false)
  const [autoBusy, setAutoBusy] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)

  const optionsOk = !optionType || (rows.length > 0 && validateRows(rows).every((e) => !e))
  const valid = !!name.trim() && optionsOk && (!!type || !!def)
  const ratingOk = stored !== 'emoji' && stored !== 'rating' ? true : glyph(code) !== ''

  const buildConfig = (base: FieldDef | null): unknown => {
    const cfg = obj(base?.config)
    if (optionType) {
      const out = buildOptionsConfig(base, stored, rows, uuidv7) as Record<string, unknown>
      const key = multi ? 'default_option_ids' : 'default_option_id'
      const ids = defaults.filter((d) => rows.some((r) => r.id === d))
      if (!ids.length) delete out[key]
      else out[key] = multi ? ids : ids[0]
      return out
    }
    if (stored === 'emoji' || stored === 'rating') return ratingConfig(base?.config, code, count)
    if (stored === 'number') return { ...cfg, precision }
    if (stored === 'currency') return { ...cfg, currency_type: currency }
    return base ? base.config : null
  }

  const commit = async (removed: string[]) => {
    setPending(true)
    try {
      if (def && removed.length) {
        const vals = await db.field_values.filter((v) => v.field_def_id === def.id).toArray()
        for (const v of vals) {
          if (v.deleted_at !== null) continue
          const next = valueAfterRemoval(def, v.value, removed)
          if (next !== v.value) await store.setFieldValue(v.item_id, def.id, next)
        }
      }
      // Merge into the stored def: auto-fill and other keys may have changed since opening.
      const fresh = def ? ((await db.field_defs.get(def.id)) ?? def) : null
      const config = type || !fresh ? buildConfig(fresh) : fresh.config
      if (def) await store.update('field_defs', def.id, { name: name.trim(), config })
      else {
        await store.createFieldDef({
          container_id: containerId,
          name: name.trim(),
          type: stored,
          config,
        })
      }
      act.onSaved()
    } finally {
      setPending(false)
    }
  }

  /** Applies at once, not on Save; reloads the rows since enabling may add week options. */
  const toggleAuto = async (on: boolean) => {
    if (!def) return
    setAutoBusy(true)
    try {
      if (on) {
        // Its toast (with Undo) comes from the undo stack.
        await fieldAuto.enableWeekAuto(def.id)
      } else await fieldAuto.disableWeekAuto(def.id)
      setAuto(on)
      const fresh = await db.field_defs.get(def.id)
      if (fresh) setRows(optionRows(fresh))
    } finally {
      setAutoBusy(false)
    }
  }

  const save = async () => {
    if (!valid || !ratingOk || pending) return
    if (def && optionType) {
      const keep = new Set(rows.map((r) => r.id))
      const removed = optionRows((await db.field_defs.get(def.id)) ?? def)
        .map((r) => r.id!)
        .filter((id) => !keep.has(id))
      if (removed.length) {
        const vals = (
          await db.field_values.filter((v) => v.field_def_id === def.id).toArray()
        ).filter((v) => v.deleted_at === null)
        const total = removed.reduce(
          (n, id) =>
            n +
            optionUsage(
              def,
              vals.map((v) => v.value),
              id,
            ),
          0,
        )
        if (total > 0) {
          setAsk({ removed, total })
          return
        }
        return commit(removed)
      }
    }
    return commit([])
  }

  return (
    <form
      className="fp-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <header className="fp-head">
        <IconButton label="Back" icon={<ArrowLeft size={16} />} onClick={act.onBack} />
        <h2 className="fp-title">{type?.label ?? fpTypeLabel(stored)}</h2>
        <IconButton label="Close" icon={<X size={16} />} onClick={act.onClose} />
      </header>
      <div className="fp-body">
        <label className="fp-label" htmlFor="fp-name">
          Field name*
        </label>
        <input
          id="fp-name"
          ref={nameRef}
          className="ui-input"
          autoFocus
          placeholder="Enter name…"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {!type && def && (
          <p className="fp-note">
            This field type ({fpTypeLabel(def.type)}) cannot be edited here. You can rename it; its
            values stay as they are.
          </p>
        )}
        {def && sharedWith.length > 0 && (
          <p className="fp-note">Also used in: {sharedWith.join(', ')}. Changes apply to all.</p>
        )}
        {type && optionType && (
          <OptionsEditor
            rows={rows}
            onRows={setRows}
            sort={sort}
            onSort={setSort}
            defaults={defaults}
            onDefaults={setDefaults}
            multi={multi}
            newId={uuidv7}
          />
        )}
        {type && (stored === 'emoji' || stored === 'rating') && (
          <div className="fp-group">
            <span className="fp-label">Emoji</span>
            <div className="fp-emojis" role="group" aria-label="Emoji">
              {EMOJIS.map(([c, label]) => (
                <button
                  key={c}
                  type="button"
                  className="fp-emoji"
                  aria-label={label}
                  aria-pressed={code === c}
                  onClick={() => setCode(c)}
                >
                  {glyph(c)}
                </button>
              ))}
              <input
                className="ui-input fp-code"
                aria-label="Custom emoji code point (hex)"
                placeholder="1f600"
                value={code}
                onChange={(e) => setCode(e.target.value.trim().replace(/^u\+/i, ''))}
              />
            </div>
            <Select
              label="Maximum"
              value={String(count)}
              options={Array.from({ length: 10 }, (_, i) => ({
                value: String(i + 1),
                label: String(i + 1),
              }))}
              onChange={(v) => setCount(Number(v))}
            />
          </div>
        )}
        {type && stored === 'number' && (
          <Select
            label="Precision"
            value={String(precision)}
            options={[0, 1, 2, 3, 4].map((n) => ({
              value: String(n),
              label: n === 0 ? '1 (no decimals)' : `1.${'0'.repeat(n)}`,
            }))}
            onChange={(v) => setPrecision(Number(v))}
          />
        )}
        {type && stored === 'currency' && (
          <Select
            label="Currency"
            value={currency}
            options={CURRENCIES.map((c) => ({ value: c, label: c }))}
            onChange={setCurrency}
          />
        )}
        {def && type && stored === 'drop_down' && canAutoWeek(def) && (
          <label className="fp-auto">
            <input
              type="checkbox"
              role="switch"
              checked={auto}
              disabled={autoBusy}
              onChange={(e) => void toggleAuto(e.target.checked)}
            />
            <span className="fp-auto-text">
              <span>ISO week of task date</span>
              <span className="fp-note">
                From the start date, else the due date. Picking a week by hand on a task overrides
                it.
              </span>
            </span>
          </label>
        )}
        {def && (
          <div className="fp-danger">
            {containerId && (
              <Button variant="ghost" onClick={() => act.onRemove(def)}>
                Remove from this list
              </Button>
            )}
            <Button variant="ghost" className="fp-del" onClick={() => act.onDelete(def)}>
              Delete field everywhere
            </Button>
          </div>
        )}
      </div>
      <footer className="fp-foot">
        <Button variant="ghost" onClick={act.onBack}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" pending={pending} disabled={!valid || !ratingOk}>
          {def ? 'Save' : 'Create'}
        </Button>
      </footer>
      {ask && (
        <ConfirmDialog
          title="Delete options in use?"
          message={
            `${ask.total} task value${ask.total === 1 ? '' : 's'} use the deleted ` +
            `option${ask.removed.length === 1 ? '' : 's'} and will be cleared.`
          }
          confirmLabel="Delete and clear"
          danger
          onConfirm={() => {
            const removed = ask.removed
            setAsk(null)
            void commit(removed)
          }}
          onCancel={() => setAsk(null)}
        />
      )}
    </form>
  )
}
