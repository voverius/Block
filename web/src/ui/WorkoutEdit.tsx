/** A new workout, or the edit of one: its name, group and exercises in order. */
import { router } from '../lib/route'
import { useEffect, useRef, useState, type HTMLAttributes } from 'react'
import { NEW_TARGET, sports } from '../data/sports'
import { sameMovement, usedExercises } from '../lib/sports'
import { browse, inMyWorkouts, NEW_VIEW } from '../lib/exerciseGroups'
import type { Exercise } from '../lib/types'
import { Button, IconButton } from './controls'
import { ExerciseFilters, useWide } from './ExerciseFilters'
import { ExerciseForm } from './ExerciseForm'
import { ExercisePicker, Thumb, ExerciseSections } from './ExercisePicker'
import { ExerciseCards } from './Exercises'
import { GroupNav } from './GroupNav'
import { GripVertical, Plus, Repeat, Trash2, X } from './icons'
import { applyDrop, DragGhost, useSortable, type Drop } from './sortable'
import type { SportsData } from './sportsData'
import { SportsBar, SportsTabs } from './sportsNav'
import { toList, toTemplate, backToList } from './workoutsNav'

interface Row {
  key: string
  id?: string
  exercise_id: string
  /** Numbers as typed. */
  sets: string
  reps_min: string
  reps_max: string
  weight: number | null
}

const rowsOf = (templateId: string, data: SportsData): Row[] =>
  data.templateExercises
    .filter((t) => t.template_id === templateId && !t.deleted_at)
    .sort((a, b) => a.position - b.position)
    .map((t) => ({
      key: t.id,
      id: t.id,
      exercise_id: t.exercise_id,
      sets: String(t.sets),
      reps_min: String(t.reps_min),
      reps_max: String(t.reps_max),
      weight: t.weight,
    }))

/** What the form holds, as `saveTemplate` takes it; rows not read yet are kept too. */
const inputOf = (templateId: string | null, name: string, group: string, rows: Row[]) => ({
  id: templateId ?? undefined,
  name,
  group,
  exercises: rows.map((r) => ({
    id: r.id,
    exercise_id: r.exercise_id,
    sets: Number(r.sets),
    reps_min: Number(r.reps_min),
    reps_max: Number(r.reps_max),
    weight: r.weight,
  })),
})

/**
 * Leaving the form saves what was changed, with Undo. A new workout needs an exercise; one
 * deleted meanwhile stays deleted.
 */
export async function saveOnLeave(
  from: ReturnType<typeof inputOf>,
  to: ReturnType<typeof inputOf>,
  save: typeof sports.saveTemplate,
  gone: boolean,
) {
  if (gone || JSON.stringify(from) === JSON.stringify(to)) return
  if (!to.id && !to.exercises.length) return
  await save(to, 'Workout saved')
}

const GROUPS = ['Push', 'Pull', 'Legs', 'Full body']

export function WorkoutEdit({ data, templateId }: { data: SportsData; templateId: string | null }) {
  const template = data.templates.find((t) => t.id === templateId && !t.deleted_at)
  // A workout just copied can be read a moment before its exercises; the form copies both once.
  // One whose exercises were all removed or deleted has its rows still, and is not waited for.
  const unread =
    templateId && (!template || !data.templateExercises.some((t) => t.template_id === templateId))
  if (unread)
    return (
      <div className="sp sp-full">
        <SportsTabs current="workouts" />
        <SportsBar title="Edit workout" onBack={backToList} />
      </div>
    )
  return <Editor key={templateId ?? 'new'} data={data} templateId={templateId} />
}

/** A card of the catalogue pane as something being dragged, apart from the rows' own ids. */
const CARD = 'cat:'

function Editor({ data, templateId }: { data: SportsData; templateId: string | null }) {
  const template = data.templates.find((t) => t.id === templateId)
  const [name, setName] = useState(template?.name ?? '')
  const [group, setGroup] = useState(template?.type ?? '')
  const [all, setRows] = useState(() => (templateId ? rowsOf(templateId, data) : []))
  const [view, setView] = useState(NEW_VIEW)
  const [adding, setAdding] = useState(false)
  const [creating, setCreating] = useState(false)
  const [swapping, setSwapping] = useState<string | null>(null)
  const wide = useWide()
  const busy = useRef(false)
  const added = useRef(0)
  const own = data.templates.filter((t) => !t.deleted_at).map((t) => t.type)
  const groups = [...new Set([...GROUPS, ...own])].filter(Boolean)
  const back = () => router.back(() => (templateId ? toTemplate(templateId, true) : toList()))
  const byId = new Map(data.exercises.map((e) => [e.id, e]))
  // a row whose exercise is not read yet is kept, just not shown
  const rows = all.flatMap((r) => {
    const exercise = byId.get(r.exercise_id)
    return exercise ? [{ ...r, exercise }] : []
  })
  const warnings = sameMovement(rows.map((r) => r.exercise))
  const change = (key: string, patch: Partial<Row>) =>
    setRows((before) => before.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const fresh = (exerciseId: string): Row => {
    const { sets, reps_min, reps_max } = NEW_TARGET
    return {
      key: `new-${added.current++}`,
      exercise_id: exerciseId,
      sets: String(sets),
      reps_min: String(reps_min),
      reps_max: String(reps_max),
      weight: null,
    }
  }
  const add = (...exerciseIds: string[]) => {
    const next = exerciseIds.map(fresh)
    setRows((before) => [...before, ...next])
  }
  const replace = (key: string, exerciseId: string) =>
    change(key, { exercise_id: exerciseId, weight: null })

  const lists = { rows: rows.map((r) => r.key) }
  const drop = (id: string, to: Drop) => {
    if (!id.startsWith(CARD)) {
      const order = applyDrop(lists, id, to).rows!
      setRows((before) => [...before].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)))
      return
    }
    const exerciseId = id.slice(CARD.length)
    const at = rows[to.index]?.key
    if (to.replace && at) return replace(at, exerciseId)
    const row = fresh(exerciseId)
    setRows((before) => {
      const i = before.findIndex((r) => r.key === at)
      const next = [...before]
      next.splice(i < 0 ? next.length : i, 0, row)
      return next
    })
  }
  const sort = useSortable({
    lists,
    onDrop: drop,
    canReplace: (id) => id.startsWith(CARD),
  })

  // Every way out unmounts the form: Back, the browser's Back, a tab.
  const draft = inputOf(templateId, name, group, all)
  const first = useRef(draft)
  const latest = useRef({ draft, gone: false })
  latest.current = { draft, gone: !!templateId && (!template || !!template.deleted_at) }
  useEffect(
    () => () => {
      if (busy.current) return
      const { draft, gone } = latest.current
      void saveOnLeave(first.current, draft, sports.saveTemplate, gone)
    },
    [],
  )
  const save = async () => {
    if (busy.current) return
    busy.current = true
    const id = await sports.saveTemplate(draft)
    router.backTo({ dest: 'sports', sportsPage: 'view', templateId: id })
  }
  const remove = async () => {
    if (busy.current || !templateId) return
    busy.current = true
    backToList()
    await sports.deleteTemplate(templateId)
  }
  const number = (row: Row, key: 'sets' | 'reps_min' | 'reps_max', label: string) => (
    <input
      className="sp-input"
      inputMode="numeric"
      maxLength={3}
      aria-label={label}
      value={row[key]}
      onFocus={(e) => e.target.select()}
      onChange={(e) => change(row.key, { [key]: e.target.value.replace(/\D/g, '') })}
    />
  )
  const saveButton = (
    <Button
      variant="primary"
      className={wide ? 'wk-save' : 'sp-big'}
      disabled={!rows.length}
      onClick={() => void save()}
    >
      Save
    </Button>
  )
  const used = usedExercises(data.sets)
  const mine = inMyWorkouts(data)
  const found = wide ? browse(data.exercises, view, mine, used) : null
  const swapped = rows.find((r) => r.key === swapping)
  const workout = (
    <div className="sp-scroll wk-left">
      <label className="wk-field">
        <span className="sp-label">Name</span>
        <input className="sp-input" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="chips tg-chips wk-types" role="group" aria-label="Group">
        {groups.map((g) => (
          <button
            key={g}
            type="button"
            className={g === group ? 'chip pick on' : 'chip pick'}
            aria-pressed={g === group}
            onClick={() => setGroup(g)}
          >
            {g}
          </button>
        ))}
        <input
          className="sp-input"
          aria-label="Other group"
          placeholder="Other group"
          value={groups.includes(group) ? '' : group}
          onChange={(e) => setGroup(e.target.value)}
        />
      </div>
      <ul className="wk-list" aria-label="Exercises in this workout" {...sort.list('rows')}>
        {rows.map((r, i) => (
          <li key={r.key} className="wk-row" {...sort.item(r.key, r.exercise.name)}>
            <button className="wk-grip" {...sort.grip(r.key, r.exercise.name)}>
              <GripVertical size={20} />
            </button>
            <Thumb exercise={r.exercise} />
            <span className="wk-what">
              <strong>{r.exercise.name}</strong>
              {warnings[i] && <small>Same movement as {warnings[i]}</small>}
            </span>
            <span className="wk-numbers">
              {number(r, 'sets', `Sets of ${r.exercise.name}`)}
              {r.exercise.measure === 'seconds' ? (
                <span>sets</span>
              ) : (
                <>
                  <span>×</span>
                  {number(r, 'reps_min', `Reps from, ${r.exercise.name}`)}
                  <span>–</span>
                  {number(r, 'reps_max', `Reps to, ${r.exercise.name}`)}
                </>
              )}
            </span>
            <IconButton
              className="wk-swap"
              label={`Swap ${r.exercise.name}`}
              icon={<Repeat size={18} />}
              onClick={() => setSwapping(r.key)}
            />
            <IconButton
              className="wk-remove"
              label={`Remove ${r.exercise.name}`}
              icon={<X size={20} />}
              onClick={() => setRows((before) => before.filter((x) => x.key !== r.key))}
            />
          </li>
        ))}
        {rows.length === 0 && (
          <li className="wk-empty">
            {wide ? 'Drag an exercise here, or tap its +' : 'No exercises yet'}
          </li>
        )}
      </ul>
      {!wide && (
        <Button icon={<Plus size={18} />} className="sp-wide" onClick={() => setAdding(true)}>
          Add exercise
        </Button>
      )}
    </div>
  )
  const card = (e: Exercise): HTMLAttributes<HTMLLIElement> => sort.source(CARD + e.id, e.name)
  return (
    <div className="sp sp-full wk-page">
      <SportsTabs current="workouts" />
      <SportsBar
        title={templateId ? 'Edit workout' : 'New workout'}
        onBack={back}
        right={
          <>
            {templateId && (
              <IconButton
                className="sp-bin"
                label="Delete workout"
                icon={<Trash2 size={20} />}
                onClick={() => void remove()}
              />
            )}
            {wide && saveButton}
          </>
        }
      />
      {wide ? (
        <div className="wk-panes">
          {workout}
          <aside className="ex-scroll" aria-label="Exercises to add">
            <div className="ex-toolbar">
              <ExerciseFilters value={view} onChange={setView} />
              <Button
                icon={<Plus size={18} />}
                className="ex-new"
                onClick={() => setCreating(true)}
              >
                New exercise
              </Button>
            </div>
            {found && (
              <>
                <GroupNav
                  chips
                  label="Exercise groups"
                  groups={found.groups}
                  value={view.text.trim() ? '' : found.group}
                  onPick={(group) => setView({ ...view, group, text: '' })}
                />
                <ExerciseSections sections={found.sections} text={view.text}>
                  {(exercises) => (
                    <ExerciseCards
                      exercises={exercises}
                      muscle={found.sayMuscle}
                      onAdd={(e) => add(e.id)}
                      drag={card}
                    />
                  )}
                </ExerciseSections>
              </>
            )}
          </aside>
        </div>
      ) : (
        workout
      )}
      {!wide && <footer className="sp-foot">{saveButton}</footer>}
      {adding && (
        <ExercisePicker
          title="Add exercise"
          exercises={data.exercises}
          used={used}
          mine={mine}
          onAdd={(ids) => {
            setAdding(false)
            add(...ids)
          }}
          onClose={() => setAdding(false)}
        />
      )}
      {swapped && (
        <ExercisePicker
          title="Swap exercise"
          exercises={data.exercises}
          like={swapped.exercise}
          used={used}
          mine={mine}
          onPick={(id) => {
            setSwapping(null)
            replace(swapped.key, id)
          }}
          onClose={() => setSwapping(null)}
        />
      )}
      {creating && (
        <ExerciseForm
          initial={{ name: view.text.trim() }}
          onSaved={(id) => {
            setCreating(false)
            add(id)
          }}
          onClose={() => setCreating(false)}
        />
      )}
      <DragGhost drag={sort.drag} />
    </div>
  )
}
