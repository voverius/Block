/** Logging a weights workout: one exercise at a time, free to move between them. */
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { usePersisted } from '../app'
import { router } from '../lib/route'
import {
  nextSetNo,
  prefill,
  resumeAt,
  setsAt,
  setText,
  shownExercise,
  slotsOf,
  usedExercises,
  workoutName,
  type SetValues,
  type Slot,
} from '../lib/sports'
import { tapGuard } from '../lib/tapGuard'
import { sports } from '../data/sports'
import { inMyWorkouts } from '../lib/exerciseGroups'
import type { Workout } from '../lib/types'
import { Button, IconButton, showToast, toaster } from './controls'
import { Barbell, Check, Plus, Repeat, Trash2 } from './icons'
import { SportsBar, toSports, backToSports } from './sportsNav'
import { useColumns } from './room'
import { Drawing } from './Drawing'
import { ExercisePicker, Thumb } from './ExercisePicker'
import { Stepper } from './SportsStepper'
import type { SportsData } from './sportsData'
import { useWakeLock } from './wakeLock'

interface Local {
  /** The exercise shown, by its slot number. */
  slot: number | null
  /** A done set being corrected. */
  editing: number | null
  /** Numbers changed but not yet logged, by "position-set-exercise". */
  draft: Record<string, SetValues>
}

export function SportsLog({ id, data }: { id: string; data: SportsData }) {
  const workout = data.workouts.find((w) => w.id === id)
  useWakeLock()
  // Cardio is not logged here.
  const gone = workout != null && (workout.deleted_at != null || workout.type !== 'weights')
  const finished = !gone && workout?.finished_at != null
  useEffect(() => {
    if (gone) toSports()
    if (finished) toDone(id)
  }, [gone, finished, id])
  if (!workout || gone || finished) return null
  return <Logging workout={workout} data={data} />
}

const toDone = (workoutId: string) =>
  router.go({ dest: 'sports', sportsPage: 'done', workoutId }, true)

/** Finish and Discard, each once however often it is tapped. */
function useEnding(id: string) {
  const busy = useRef(false)
  const note = useRef<number>(undefined)
  /** The "no sets yet" note goes with the workout it speaks of. */
  const hush = () => {
    if (note.current !== undefined) toaster.dismiss(note.current)
  }
  // the note does not outlive the screen it was made on
  useEffect(() => hush, [])
  const once = async (run: () => Promise<void>) => {
    if (busy.current) return
    busy.current = true
    try {
      await run()
    } finally {
      busy.current = false
    }
  }
  return {
    hush,
    finish: () =>
      once(async () => {
        if (await sports.finish(id)) toDone(id)
        else {
          const run = () => {
            hush()
            toSports()
            void sports.discard(id)
          }
          hush()
          note.current = showToast({ text: 'No sets yet', action: { label: 'Discard', run } })
        }
      }),
    discard: () =>
      once(async () => {
        hush()
        toSports()
        await sports.discard(id)
      }),
  }
}

function Logging({ workout, data }: { workout: Workout; data: SportsData }) {
  const slots = slotsOf(workout, data)
  const [local, setLocal] = usePersisted<Local>(`block.sports.${workout.id}`, {
    slot: null,
    editing: null,
    draft: {},
  })
  const [picking, setPicking] = useState<'swap' | 'add' | null>(null)
  const columns = useColumns()
  const shown = useRef<HTMLButtonElement>(null)
  const pick = (what: 'swap' | 'add' | null) => {
    tapGuard.arm()
    setPicking(what)
  }
  const busy = useRef(false)
  const end = useEnding(workout.id)
  const name = workoutName(workout, data.templates)
  const at = slots.findIndex((s) => s.position === local.slot)
  const index = at < 0 ? resumeAt(slots, workout.id, data.sets) : at
  const slot = slots[index]
  useEffect(() => {
    shown.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [slot?.position])
  const ends = (
    <div className="sp-ends">
      <Button onClick={() => void end.finish()}>Finish</Button>
      <Button variant="ghost" onClick={() => void end.discard()}>
        Discard
      </Button>
    </div>
  )
  if (!slot) return <SportsBar title={name} onBack={backToSports} right={ends} />
  const done = setsAt(workout.id, slot.position, data.sets)
  const next = nextSetNo(slot, workout.id, data.sets)
  const row = local.editing === null ? undefined : done.find((s) => s.set_no === local.editing)
  // A correction keeps the exercise it was logged with.
  const ex = shownExercise(slot.exercise, row, data.exercises)
  const setNo = row?.set_no ?? Math.min(next, slot.sets)
  const complete = !row && next > slot.sets
  const key = `${slot.position}-${setNo}-${ex.id}`
  const from = prefill(ex, slot, workout.id, setNo, data.sets, data.workouts)
  const values: SetValues =
    local.draft[key] ??
    (row ? { weight: row.weight, reps: row.reps, seconds: row.seconds } : from.values)
  const change = (patch: Partial<SetValues>) =>
    setLocal({
      ...local,
      slot: slot.position,
      draft: { ...local.draft, [key]: { ...values, ...patch } },
    })
  const open = (s: Slot) => nextSetNo(s, workout.id, data.sets) <= s.sets
  /** The next exercise with a set left, looking past this one first. */
  const other = [...slots.keys()]
    .map((i) => (index + 1 + i) % slots.length)
    .find((i) => i !== index && open(slots[i]!))
  /** The drafts without one set's, so it opens with what was logged. */
  const forget = (no: number) =>
    Object.fromEntries(
      Object.entries(local.draft).filter(([k]) => !k.startsWith(`${slot.position}-${no}-`)),
    )
  const openSet = (no: number | null) => {
    tapGuard.arm()
    setLocal({ slot: slot.position, editing: no, draft: no === null ? local.draft : forget(no) })
  }
  const goTo = (position: number) => {
    tapGuard.arm()
    setLocal({ ...local, slot: position, editing: null })
  }
  /** The exercise picked takes this slot's place, or comes at the end. */
  const take = async (exerciseId: string) => {
    const what = picking
    pick(null)
    const position =
      what === 'swap'
        ? await sports.swapExercise(workout.id, slot.position, exerciseId)
        : await sports.addExercise(workout.id, exerciseId)
    if (position !== undefined) goTo(position)
  }

  const setDone = async () => {
    if (busy.current) return
    busy.current = true
    tapGuard.arm()
    try {
      end.hush()
      await sports.saveSet(workout.id, slot.position, setNo, {
        exerciseId: ex.id,
        ...values,
        target: row ? row.target : slot.reps_min,
      })
      const draft = forget(setNo)
      const taken = new Set([...done.map((s) => s.set_no), setNo])
      const stays = row !== undefined || taken.size < slot.sets
      const position = stays || other === undefined ? slot.position : slots[other]!.position
      setLocal({ slot: position, editing: null, draft })
    } finally {
      busy.current = false
    }
  }

  const remove = async () => {
    tapGuard.arm()
    await sports.removeSet(workout.id, slot.position, setNo)
    setLocal({ slot: slot.position, editing: null, draft: forget(setNo) })
  }

  const action = (
    <>
      {!complete ? (
        <Button
          variant="primary"
          className="sp-big"
          icon={<Check size={22} />}
          onClick={() => void setDone()}
        >
          {row ? 'Save set' : 'Set done'}
        </Button>
      ) : other !== undefined ? (
        <Button variant="primary" className="sp-big" onClick={() => goTo(slots[other]!.position)}>
          Next exercise
        </Button>
      ) : (
        <Button variant="primary" className="sp-big" onClick={() => void end.finish()}>
          Finish
        </Button>
      )}
    </>
  )

  const strip = (
    <nav className="sp-strip" aria-label="Exercises">
      {slots.map((s) => {
        const count = setsAt(workout.id, s.position, data.sets).length
        const all = nextSetNo(s, workout.id, data.sets) > s.sets
        const here = s.position === slot.position
        return (
          <button
            key={s.position}
            ref={here ? shown : undefined}
            className="sp-chip"
            // the chip widens with its name, so two lines hold all of it
            style={{ '--chars': s.exercise.name.length } as CSSProperties}
            aria-current={here ? 'step' : undefined}
            onClick={() => goTo(s.position)}
          >
            <Thumb exercise={s.exercise} />
            <span>{s.exercise.name}</span>
            <small className={all ? 'sp-ticked' : undefined}>
              {all ? <Check size={16} aria-label="Done" /> : `${count}/${s.sets}`}
            </small>
          </button>
        )
      })}
      <button className="sp-chip sp-add" onClick={() => pick('add')}>
        <span className="sp-thumb">
          <Plus size={24} />
        </span>
        <span>Add exercise</span>
      </button>
    </nav>
  )

  return (
    <div className="sp sp-full sp-logging">
      <SportsBar title={name} onBack={backToSports} right={ends} />
      <div className="sp-body">
        {strip}
        <div className="sp-main-col">
          <div className="sp-scroll sp-two sp-log">
            <div className="sp-col">
              <div className="sp-exercise">
                {!ex.image && (
                  <span className="sp-image">
                    <Barbell size={40} />
                  </span>
                )}
                <div>
                  <h2>{ex.name}</h2>
                  {ex.guide_url && (
                    <a href={ex.guide_url} target="_blank" rel="noreferrer">
                      How to do it
                    </a>
                  )}
                </div>
                {!row && !slot.closed && (
                  <Button icon={<Repeat size={18} />} onClick={() => pick('swap')}>
                    Swap
                  </Button>
                )}
              </div>
              {ex.image && <Drawing key={ex.id} url={ex.image} name={ex.name} />}
            </div>
            <div className="sp-col">
              <div className="sp-setno">
                {complete ? `${slot.sets} of ${slot.sets} done` : `Set ${setNo} of ${slot.sets}`}
                {!complete && (
                  <span className="sp-last">
                    {from.last ? `Last time: ${setText(from.last)}` : 'First time'}
                  </span>
                )}
                {!complete && row && (
                  <IconButton
                    className="sp-bin"
                    label="Delete set"
                    icon={<Trash2 size={20} />}
                    onClick={() => void remove()}
                  />
                )}
              </div>
              <div className="sp-segments sp-sets">
                {Array.from({ length: slot.sets }, (_, i) => {
                  const has = done.some((s) => s.set_no === i + 1)
                  const current = !complete && setNo === i + 1
                  return (
                    <button
                      key={i}
                      aria-label={`Set ${i + 1}${has ? ', done' : ''}`}
                      aria-current={current ? 'step' : undefined}
                      disabled={!has && i + 1 !== next}
                      onClick={() => openSet(has ? i + 1 : null)}
                    >
                      <span
                        className={[has && 'done', current && 'current'].filter(Boolean).join(' ')}
                      />
                    </button>
                  )
                })}
              </div>
              {!complete && (
                <>
                  {ex.measure === 'weight_reps' && (
                    <Stepper
                      key={`w-${key}`}
                      label="Weight, kg"
                      decimals
                      value={values.weight}
                      step={ex.weight_step ?? 2.5}
                      onChange={(weight) => change({ weight })}
                    />
                  )}
                  {ex.measure === 'seconds' ? (
                    <Stepper
                      key={`s-${key}`}
                      label="Seconds"
                      max={3600}
                      value={values.seconds}
                      step={5}
                      onChange={(seconds) => change({ seconds })}
                    />
                  ) : (
                    <Stepper
                      key={`r-${key}`}
                      label="Reps"
                      value={values.reps}
                      step={1}
                      onChange={(reps) => change({ reps })}
                    />
                  )}
                </>
              )}
              {columns > 1 && action}
            </div>
          </div>
          {columns === 1 && <footer className="sp-foot">{action}</footer>}
        </div>
      </div>
      {picking && (
        <ExercisePicker
          title={picking === 'swap' ? 'Swap exercise' : 'Add exercise'}
          exercises={data.exercises}
          used={usedExercises(data.sets)}
          mine={inMyWorkouts(data)}
          like={picking === 'swap' ? slot.exercise : undefined}
          skip={
            picking === 'swap'
              ? new Set([
                  ...slots.map((s) => s.exercise.id),
                  ...data.sets
                    .filter((s) => s.workout_id === workout.id && !s.deleted_at)
                    .map((s) => s.exercise_id),
                ])
              : undefined
          }
          onPick={(id) => void take(id)}
          onClose={() => pick(null)}
        />
      )}
    </div>
  )
}
