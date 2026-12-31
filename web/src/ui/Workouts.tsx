/** The workouts: look at one without starting it, start, copy, or make your own. */
import { useRef, useState, useEffect } from 'react'
import { router, type SportsPage } from '../lib/route'
import {
  activeWorkout,
  countText,
  groupOf,
  mainMuscles,
  nextTemplate,
  templateSlots,
  workoutName,
} from '../lib/sports'
import { sports } from '../data/sports'
import type { WorkoutTemplate } from '../lib/types'
import { AddCardio } from './AddCardio'
import { Button } from './controls'
import { Picture, Thumb } from './ExercisePicker'
import { Copy, Pencil, Plus } from './icons'
import { useColumns } from './room'
import type { SportsData } from './sportsData'
import { openWorkout, SportsBar, SportsTabs, useStart } from './sportsNav'
import { WorkoutBadge } from './WorkoutBadge'
import { WorkoutEdit } from './WorkoutEdit'
import { repsText, toNew, toTemplate, backToList } from './workoutsNav'

interface Props {
  page: SportsPage
  templateId: string | null
  data: SportsData
}

export function Workouts({ page, templateId, data }: Props) {
  if (page === 'new') return <WorkoutEdit data={data} templateId={null} />
  if (page === 'edit') return <WorkoutEdit key={templateId} data={data} templateId={templateId} />
  if (page === 'view') return <View data={data} templateId={templateId} />
  return <List data={data} />
}

const GROUPS = ['Push', 'Pull', 'Legs', 'Full body']
const rank = (group: string) => {
  const at = GROUPS.indexOf(group)
  return at < 0 ? GROUPS.length : at
}

/** The running workout: back into it, or throw it away. */
function Running({ data }: { data: SportsData }) {
  const active = activeWorkout(data.workouts)
  if (!active) return null
  return (
    <section className="sp-card wk-running">
      <div className="sp-head">
        <span className="sp-title">
          <span className="sp-label">In progress</span>
          <strong>{workoutName(active, data.templates)}</strong>
        </span>
        <WorkoutBadge group={groupOf(active, data.templates)} />
      </div>
      <div className="sp-end">
        <Button variant="primary" className="sp-big" onClick={() => openWorkout(active.id)}>
          Continue
        </Button>
        <Button variant="ghost" className="sp-big" onClick={() => void sports.discard(active.id)}>
          Discard
        </Button>
      </div>
    </section>
  )
}

/** Kept while looking at one workout and coming back; null is All. */
let chosen: string | null = null

function List({ data }: { data: SportsData }) {
  const columns = useColumns()
  const next = nextTemplate(data.templates, data.plans, data.workouts, data.sets)
  const [picked, setPicked] = useState(chosen)
  const [cardio, setCardio] = useState(false)
  const templates = data.templates.filter((t) => !t.deleted_at)
  const own = templates.map((t) => t.type)
  const groups = [...new Set([...GROUPS, ...own])].sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b),
  )
  // a group that lost its last workout is not left chosen
  const one = picked !== null && (GROUPS.includes(picked) || own.includes(picked)) ? picked : null
  const choose = (group: string | null) => setPicked((chosen = group))
  const active = activeWorkout(data.workouts)
  // while one runs nothing is "up next"
  const marked = active ? active.template_id : next?.id
  const phone = columns === 1
  const card = (t: WorkoutTemplate) => {
    const slots = templateSlots(t.id, data.templateExercises, data.exercises)
    const muscles = mainMuscles(slots.map((s) => s.exercise))
    const sets = slots.reduce((sum, s) => sum + s.sets, 0)
    return (
      <li key={t.id}>
        <button
          type="button"
          className={t.id === marked ? 'wk-card wk-up' : 'wk-card'}
          onClick={() => toTemplate(t.id)}
        >
          <span className="wk-name">
            <strong>{t.name}</strong>
            {t.id === marked && <em>{active ? 'In progress' : 'Up next'}</em>}
          </span>
          <span className="wk-muscles">{muscles || 'No exercises'}</span>
          <span className="wk-size">
            {phone
              ? countText(sets, 'set')
              : `${countText(slots.length, 'exercise')} · ${countText(sets, 'set')}`}
          </span>
          {!phone && one !== null && (
            <span className="wk-thumbs">
              {slots.slice(0, 6).map((s) => (
                <Thumb key={s.position} exercise={s.exercise} />
              ))}
            </span>
          )}
        </button>
      </li>
    )
  }
  const inGroup = (group: string) =>
    templates.filter((t) => t.type === group).sort((a, b) => a.position - b.position)
  const shown = groups.filter((g) => (one === null ? inGroup(g).length > 0 : g === one))
  const actions = (
    <div className="wk-actions">
      <Button icon={<Plus size={18} />} onClick={toNew}>
        New workout
      </Button>
      <Button icon={<Plus size={18} />} onClick={() => setCardio(true)}>
        Add cardio
      </Button>
    </div>
  )
  return (
    <div className="sp sp-full">
      <SportsTabs current="workouts" />
      <div className="sp-scroll">
        {active && <Running data={data} />}
        <div className="wk-toolbar">
          <div className="chips tg-chips wk-filter" role="group" aria-label="Group">
            {[null, ...groups.filter(Boolean)].map((g) => (
              <button
                key={g ?? ''}
                type="button"
                className={one === g ? 'chip pick on' : 'chip pick'}
                aria-pressed={one === g}
                onClick={() => choose(g)}
              >
                {g ?? 'All'}
              </button>
            ))}
          </div>
          {!phone && actions}
        </div>
        <div className={`wk-groups${one === null ? '' : ' wk-one'}${phone ? ' wk-rows-list' : ''}`}>
          {shown.map((group) => {
            const list = inGroup(group)
            const cards = list.length ? (
              <ul>{list.map(card)}</ul>
            ) : (
              <p className="ex-none">No {group} workout yet.</p>
            )
            // a phone has plain rows: the chips say the group
            return phone ? (
              <section key={group} aria-label={group || 'Workout'}>
                {cards}
              </section>
            ) : (
              <section key={group} className="wk-panel" aria-label={group || 'Workout'}>
                <h2>
                  <WorkoutBadge group={group} />
                </h2>
                {cards}
              </section>
            )
          })}
        </div>
        {phone && actions}
      </div>
      {cardio && <AddCardio onClose={() => setCardio(false)} />}
    </div>
  )
}

function View({ data, templateId }: { data: SportsData; templateId: string | null }) {
  const start = useStart()
  const columns = useColumns()
  const busy = useRef(false)
  const template = data.templates.find((t) => t.id === templateId && !t.deleted_at)
  const deleted = !template && data.templates.some((t) => t.id === templateId)
  // Deleting from the editor steps back onto this page: it has nothing left to show.
  useEffect(() => {
    if (deleted) backToList()
  }, [deleted])
  if (!template)
    return (
      <div className="sp sp-full">
        <SportsTabs current="workouts" />
        <SportsBar title="Workout" onBack={backToList} />
      </div>
    )
  const active = activeWorkout(data.workouts)
  const other = active && active.template_id !== template.id
  const slots = templateSlots(template.id, data.templateExercises, data.exercises)
  const copy = async () => {
    if (busy.current) return
    busy.current = true
    const id = await sports.copyTemplate(template.id)
    busy.current = false
    if (id) router.go({ dest: 'sports', sportsPage: 'edit', templateId: id })
  }
  const actions = (
    <>
      {active ? (
        <Button variant="primary" className="sp-big" onClick={() => openWorkout(active.id)}>
          {other ? `Continue ${workoutName(active, data.templates)}` : 'Continue'}
        </Button>
      ) : (
        <Button
          variant="primary"
          className="sp-big"
          disabled={!slots.length}
          onClick={() => void start({ templateId: template.id })}
        >
          Start
        </Button>
      )}
      <div className="sp-end">
        {active && (
          <Button variant="ghost" onClick={() => void sports.discard(active.id)}>
            Discard
          </Button>
        )}
        <Button
          icon={<Pencil size={18} />}
          onClick={() => router.go({ dest: 'sports', sportsPage: 'edit', templateId: template.id })}
        >
          Edit
        </Button>
        <Button icon={<Copy size={18} />} onClick={() => void copy()}>
          Copy
        </Button>
      </div>
    </>
  )
  return (
    <div className="sp sp-full wk-page">
      <SportsTabs current="workouts" />
      <SportsBar
        title={template.name}
        onBack={backToList}
        right={<WorkoutBadge group={template.type} />}
      />
      <div className="sp-scroll">
        {columns > 1 ? (
          <>
            <div className="wk-buttons">{actions}</div>
            <ul className="wk-grid">
              {slots.map((s) => (
                <li key={s.position} className="sp-card wk-tile">
                  <Picture exercise={s.exercise} />
                  <div>
                    <span>{s.exercise.name}</span>
                    <strong>{repsText(s)}</strong>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <ul className="sp-list wk-rows">
            {slots.map((s) => (
              <li key={s.position} className="sp-item">
                <Thumb exercise={s.exercise} />
                <span>{s.exercise.name}</span>
                <strong>{repsText(s)}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
      {columns === 1 && <footer className="sp-foot">{actions}</footer>}
    </div>
  )
}
