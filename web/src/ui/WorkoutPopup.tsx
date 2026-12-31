/** One past workout over the page: what it was, what it cost, and each exercise's sets. */
import { useState } from 'react'
import { exerciseRows, shortDay, workoutTiles } from '../lib/history'
import { router } from '../lib/route'
import { clockText } from '../lib/settings'
import { cardioText, groupOf, workoutName } from '../lib/sports'
import { madeUpTime } from '../data/cardio'
import { useSettings } from '../data/settings'
import { sports } from '../data/sports'
import { Dialog } from './controls'
import { Drawing } from './Drawing'
import { useGarmin } from './garminData'
import { ChevronRight } from './icons'
import { LiftLine } from './SportsCharts'
import type { SportsData } from './sportsData'
import { WorkoutBadge } from './WorkoutBadge'

export function WorkoutPopup({
  data,
  id,
  onClose,
}: {
  data: SportsData
  id: string
  onClose: () => void
}) {
  const { activities } = useGarmin()
  const { timeFormat } = useSettings()
  const [lift, setLift] = useState<number | null>(null)
  const w = data.workouts.find((x) => x.id === id && !x.deleted_at)
  if (!w) return null
  const activity = activities.find((a) => a.id === w.garmin_activity_id)
  const tiles = workoutTiles(w, activity)
  const settings = cardioText(w.settings)
  const rows = exerciseRows(id, data.exercises, data.sets, data.workouts)
  const name = workoutName(w, data.templates)
  const at = (ms: number) => clockText(ms, timeFormat)
  const times =
    w.finished_at === null || madeUpTime(w) ? '' : `, ${at(w.created_at)}–${at(w.finished_at)}`
  return (
    <Dialog
      title={name}
      heading={
        <div className="wp-head">
          <WorkoutBadge group={groupOf(w, data.templates)} cardio={w.type} />
          <div>
            <h2>{name}</h2>
            <span>
              {shortDay(w.finished_at ?? w.created_at, Date.now())}
              {times}
            </span>
          </div>
        </div>
      }
      onClose={onClose}
      className="wp-dialog"
      onDelete={() => {
        void sports.discard(id)
        onClose()
      }}
      deleteLabel={w.type === 'weights' ? 'Delete workout' : 'Delete cardio'}
    >
      <div className="sp wp">
        {tiles.length > 0 && (
          <dl className="wp-tiles">
            {tiles.map((t) => (
              <div key={t.label}>
                <dt>{t.label}</dt>
                <dd>{t.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {settings && <p className="sp-setting">{settings}</p>}
        {rows.length > 0 && (
          <ul className="wp-rows">
            {rows.map((r) => {
              const exercise = data.exercises.find((e) => e.id === r.exerciseId)
              const open = lift === r.position
              return (
                <li key={r.position}>
                  <button
                    type="button"
                    className="wp-row"
                    aria-expanded={open}
                    onClick={() => setLift(open ? null : r.position)}
                  >
                    {exercise?.image && <Drawing url={exercise.image} name="" thumb />}
                    <span>
                      <strong>{r.name}</strong>
                      <small>{r.sets.join(' · ')}</small>
                    </span>
                    {r.gain && <span className="wp-gain">{r.gain}</span>}
                  </button>
                  {open && (
                    <>
                      <LiftLine data={data} id={r.exerciseId} />
                      {exercise && (
                        <button
                          type="button"
                          className="wc-more"
                          onClick={() => {
                            onClose()
                            router.goFromPopup({
                              dest: 'sports',
                              sportsPage: 'exercise',
                              exerciseId: exercise.id,
                            })
                          }}
                        >
                          Open exercise
                          <ChevronRight size={16} />
                        </button>
                      )}
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Dialog>
  )
}
