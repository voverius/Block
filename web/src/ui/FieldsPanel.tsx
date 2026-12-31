import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { useIsMobile } from '../app'
import { db } from '../data/db'
import { store } from '../data/store'
import { fieldUsage, planRemoval, relevantDefs } from '../lib/fields'
import { rankMatches } from '../lib/match'
import type { Container, FieldDef, FieldLocation } from '../lib/types'
import { ConfirmDialog, IconButton } from './controls'
import { trapTab, useFocusReturn, useLayer } from './controls/layers'
import { FieldForm } from './FieldsPanelForm'
import { NEW_TYPES, fpTypeLabel, fpTypeOf, type FpType } from './FieldsPanelTypes'
import { Minus, Pencil, Search, Trash2, X } from './icons'

interface Props {
  /** The list, folder or space whose fields are managed; null for workspace-wide fields. */
  containerId: string | null
  onClose: () => void
  /** Opens straight into this field's edit form. */
  editDefId?: string
}

type View = { kind: 'tabs' } | { kind: 'form'; type: FpType | null; def: FieldDef | null }
type Tab = 'create' | 'existing'

/** Fields side panel (ClickUp parity): create a field by type, add existing, edit, remove. */
export function FieldsPanel({ containerId, onClose, editDefId }: Props) {
  const phone = useIsMobile()
  const ref = useRef<HTMLElement>(null)
  const data = useLiveQuery(async () => {
    const [defs, locs, containers, values, items] = await Promise.all([
      db.field_defs.toArray(),
      db.field_locations.toArray(),
      db.containers.toArray(),
      db.field_values.toArray(),
      db.items.toArray(),
    ])
    const itemContainer = new Map(
      items.filter((i) => i.deleted_at === null).map((i) => [i.id, i.container_id]),
    )
    return {
      defs: defs.filter((d) => d.deleted_at === null),
      locs,
      containers: new Map(containers.filter((c) => c.deleted_at === null).map((c) => [c.id, c])),
      usage: fieldUsage(values, itemContainer),
    }
  }, [])
  const [view, setView] = useState<View>({ kind: 'tabs' })
  const [tab, setTab] = useState<Tab>('create')
  const [q, setQ] = useState('')
  const [confirm, setConfirm] = useState<FieldDef | null>(null)
  const opened = useRef(false)

  const back = () => {
    // Escape while typing in the form leaves the field first; the draft stays.
    const typing = document.activeElement
    if (
      view.kind === 'form' &&
      typing instanceof HTMLInputElement &&
      ref.current?.contains(typing) &&
      typing.value !== ''
    ) {
      typing.blur()
      return false
    }
    if (view.kind === 'form') {
      if (editDefId) onClose()
      else setView({ kind: 'tabs' })
      return false
    }
    onClose()
  }
  useLayer({ ref, onEscape: () => void back(), onOutside: onClose, onBack: back })
  useFocusReturn(ref)

  const model = useMemo(() => {
    if (!data) return null
    const names = data.containers as Map<string, Container>
    const path: string[] = []
    for (let c = containerId; c; c = names.get(c)?.parent_id ?? null) path.unshift(c)
    const usedHere = new Set(
      containerId
        ? data.defs
            .filter((d) => data.usage.get(d.id)?.containers.has(containerId))
            .map((d) => d.id)
        : [],
    )
    const inList = containerId
      ? relevantDefs(data.defs, new Set(path), new Set(), usedHere, data.locs)
      : data.defs.filter((d) => d.container_id === null)
    const ids = new Set(inList.map((d) => d.id))
    const otherDefs = data.defs.filter((d) => !ids.has(d.id))
    const lists = (d: FieldDef) => {
      const out = new Set<string>(data.usage.get(d.id)?.containers ?? [])
      const live = data.locs.filter((l) => l.field_def_id === d.id && l.deleted_at === null)
      for (const l of live) out.add(l.container_id)
      if (!live.length && !data.locs.some((l) => l.field_def_id === d.id) && d.container_id) {
        out.add(d.container_id)
      }
      return [...out].map((c) => names.get(c)?.name ?? '').filter(Boolean)
    }
    const childrenOf = (id: string) =>
      [...names.values()].filter((c) => c.parent_id === id).map((c) => c.id)
    return { path, inList, otherDefs, lists, childrenOf }
  }, [data, containerId])

  useEffect(() => {
    if (!editDefId || opened.current || !data) return
    const def = data.defs.find((d) => d.id === editDefId)
    if (!def) return
    opened.current = true
    setView({ kind: 'form', type: fpTypeOf(def.type) ?? null, def })
  }, [editDefId, data])

  const stamp = (def: FieldDef, cid: string, dead: boolean, t: number): FieldLocation => {
    const prev = data?.locs.find((l) => l.field_def_id === def.id && l.container_id === cid)
    return {
      field_def_id: def.id,
      container_id: cid,
      created_at: prev?.created_at ?? t,
      updated_at: t,
      deleted_at: dead ? t : null,
    }
  }

  /** Links the def to this list; a def with no location rows first keeps where it showed. */
  const addToList = async (def: FieldDef) => {
    if (!data || !containerId) return
    const t = store.now()
    const rows = new Map<string, FieldLocation>()
    if (!data.locs.some((l) => l.field_def_id === def.id)) {
      const keep = def.container_id
        ? [def.container_id]
        : [...(data.usage.get(def.id)?.containers ?? [])]
      for (const c of keep) rows.set(c, stamp(def, c, false, t))
    }
    rows.set(containerId, stamp(def, containerId, false, t))
    await store.put('field_locations', [...rows.values()])
  }

  /** Takes the def off this list only; the definition and every value stay. */
  const removeFromList = async (def: FieldDef) => {
    if (!data || !model || !containerId) return
    const t = store.now()
    const mine = data.locs.filter((l) => l.field_def_id === def.id)
    const live = mine.filter((l) => l.deleted_at === null).map((l) => l.container_id)
    const rows = new Map<string, FieldLocation>()
    let cover = live
    if (!mine.length && def.container_id) cover = [def.container_id]
    if (!mine.length && !def.container_id) {
      for (const c of data.usage.get(def.id)?.containers ?? []) {
        if (c !== containerId) rows.set(c, stamp(def, c, false, t))
      }
    }
    const plan = planRemoval(cover, model.path, model.childrenOf)
    for (const c of plan.add) rows.set(c, stamp(def, c, false, t))
    for (const c of plan.drop) rows.set(c, stamp(def, c, true, t))
    // A removed row in scope hides the def here, and also keeps it from falling back.
    rows.set(containerId, stamp(def, containerId, true, t))
    await store.put('field_locations', [...rows.values()])
    if (view.kind === 'form') setView({ kind: 'tabs' })
  }

  const deleteEverywhere = async (def: FieldDef) => {
    await store.remove('field_defs', def.id)
    setConfirm(null)
    setView({ kind: 'tabs' })
  }

  const types = q.trim() ? rankMatches(q, NEW_TYPES, (t) => t.label) : NEW_TYPES
  const search = <T extends FieldDef>(defs: T[]) =>
    q.trim() ? rankMatches(q, defs, (d) => d.name) : defs
  const valuesOf = (d: FieldDef) => data?.usage.get(d.id)?.count ?? 0

  const body =
    view.kind === 'form' ? (
      <FieldForm
        key={view.def?.id ?? view.type?.id}
        type={view.type}
        def={view.def}
        containerId={containerId}
        sharedWith={
          view.def && model
            ? model
                .lists(view.def)
                .filter((n) => n !== data?.containers.get(containerId ?? '')?.name)
            : []
        }
        onBack={() => (editDefId ? onClose() : setView({ kind: 'tabs' }))}
        onClose={onClose}
        onSaved={() => {
          // A new field lands on the task, like ClickUp: the panel closes.
          if (editDefId || !view.def) return onClose()
          setTab(tab)
          setQ('')
          setView({ kind: 'tabs' })
        }}
        onRemove={(d) => void removeFromList(d)}
        onDelete={setConfirm}
      />
    ) : (
      <>
        <header className="fp-head">
          <h2 className="fp-title">Fields</h2>
          <IconButton label="Close" icon={<X size={16} />} onClick={onClose} />
        </header>
        <div className="fp-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="text"
            role="searchbox"
            aria-label="Search task fields"
            placeholder="Search task fields"
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="fp-tabs" role="tablist">
          {(['create', 'existing'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className="fp-tab"
              onClick={() => setTab(t)}
            >
              {t === 'create' ? 'Create new' : 'Add existing'}
            </button>
          ))}
        </div>
        <div className="fp-body" role="tabpanel">
          {tab === 'create' ? (
            <ul className="plain fp-types">
              {types.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    className="fp-type"
                    onClick={() => setView({ kind: 'form', type: t, def: null })}
                  >
                    <span className="fp-type-ic" style={{ color: t.color }}>
                      <t.icon size={16} />
                    </span>
                    {t.label}
                  </button>
                </li>
              ))}
              {types.length === 0 && <li className="fp-empty">No matching field type.</li>}
            </ul>
          ) : (
            model && (
              <>
                <h3 className="fp-section">In this list</h3>
                <ul className="plain fp-defs">
                  {search(model.inList).map((d) => (
                    <li key={d.id} className="fp-def">
                      <div className="fp-def-main">
                        <span className="fp-def-name">{d.name}</span>
                        <span className="fp-def-meta">
                          {fpTypeLabel(d.type)} · {valuesOf(d)} value{valuesOf(d) === 1 ? '' : 's'}
                        </span>
                      </div>
                      <IconButton
                        label={`Edit ${d.name}`}
                        icon={<Pencil size={14} />}
                        onClick={() =>
                          setView({ kind: 'form', type: fpTypeOf(d.type) ?? null, def: d })
                        }
                      />
                      {containerId && (
                        <IconButton
                          label={`Remove ${d.name} from this list`}
                          icon={<Minus size={14} />}
                          onClick={() => void removeFromList(d)}
                        />
                      )}
                      <IconButton
                        label={`Delete ${d.name} everywhere`}
                        icon={<Trash2 size={14} />}
                        onClick={() => setConfirm(d)}
                      />
                    </li>
                  ))}
                  {search(model.inList).length === 0 && (
                    <li className="fp-empty">No fields in this list.</li>
                  )}
                </ul>
                {containerId && (
                  <>
                    <h3 className="fp-section">Other fields</h3>
                    <ul className="plain fp-defs">
                      {search(model.otherDefs).map((d) => (
                        <li key={d.id}>
                          <button
                            type="button"
                            className="fp-def fp-pick"
                            onClick={() => void addToList(d)}
                          >
                            <span className="fp-def-main">
                              <span className="fp-def-name">{d.name}</span>
                              <span className="fp-def-meta">
                                {fpTypeLabel(d.type)}
                                {model.lists(d).length ? ` · ${model.lists(d).join(', ')}` : ''}
                              </span>
                            </span>
                            <span className="fp-add-hint">Add</span>
                          </button>
                        </li>
                      ))}
                      {search(model.otherDefs).length === 0 && (
                        <li className="fp-empty">No other fields to add.</li>
                      )}
                    </ul>
                  </>
                )}
              </>
            )
          )}
        </div>
      </>
    )

  return createPortal(
    <div className={`fp-scrim${phone ? ' phone' : ''}`}>
      <aside
        ref={ref}
        className="fp-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Fields"
        data-layer=""
        tabIndex={-1}
        onKeyDown={(e) => ref.current && trapTab(e, ref.current)}
      >
        {body}
      </aside>
      {confirm && (
        <ConfirmDialog
          title={`Delete “${confirm.name}” everywhere?`}
          message={deleteMessage(confirm, valuesOf(confirm), model?.lists(confirm) ?? [])}
          confirmLabel="Delete field"
          danger
          onConfirm={() => void deleteEverywhere(confirm)}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>,
    document.body,
  )
}

function deleteMessage(def: FieldDef, values: number, lists: string[]) {
  const where = lists.length ? ` It is used in: ${lists.join(', ')}.` : ''
  return (
    `${values} task value${values === 1 ? '' : 's'} of “${def.name}” will be lost.${where} ` +
    'To keep the values, remove the field from this list instead.'
  )
}
