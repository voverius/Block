import { useEffect, useLayoutEffect, useState } from 'react'
import type { SportsPage } from '../lib/route'
import {
  activeWorkout,
  groupOf,
  nextTemplate,
  slotsOf,
  templateSlots,
  workoutName,
} from '../lib/sports'
import { useSettings } from '../data/settings'
import { kept, prefetch } from '../lib/drawings'
import { tapGuard } from '../lib/tapGuard'
import { sports } from '../data/sports'
import { Button } from './controls'
import { toTemplate } from './workoutsNav'
import { ExercisePage } from './ExercisePage'
import { Exercises } from './Exercises'
import { LiftsCard } from './SportsCharts'
import { HistoryList, HistoryPage } from './SportsHistory'
import { WorkoutBadge } from './WorkoutBadge'
import { WorkoutPopup } from './WorkoutPopup'
import { useSportsData, type SportsData } from './sportsData'
import { loaded } from './rows'
import { FoodCard } from './FoodCard'
import { CardHead } from './CardHead'
import { Calendar } from './icons'
import { BurntCard } from './BurntCard'
import { SportsLog } from './SportsLog'
import { SportsDone } from './SportsDone'
import { openWorkout, SportsBar, toSports, useStart } from './sportsNav'
import { Workouts } from './Workouts'
import { HomeCards } from './HomeCards'
import { WeekCard } from './WeekCard'
import { ReachedCard } from './diet/ReachedCard'
import { WeightCard } from './WeightCard'

// The food pages take the header from here.
export { SportsBar, toSports }

const RECENT = 8

interface Props {
  page: SportsPage | null
  workoutId: string | null
  templateId: string | null
  exerciseId: string | null
}

export function Sports({ page, workoutId, templateId, exerciseId }: Props) {
  const data = useSportsData()
  // Each new screen holds the spot just tapped. While Sports shows, toasts get a strip of their
  // own under the page; a hidden view runs the cleanup.
  useLayoutEffect(() => {
    tapGuard.arm()
    document.body.classList.add('sp-page')
    return () => document.body.classList.remove('sp-page')
  }, [page, workoutId, templateId, exerciseId])
  useThumbnailsAhead(data.exercises)
  // A set is numbered from the sets already there: nothing shows until all tables are read.
  if (!loaded(data)) return null
  if (page === 'workouts' || page === 'new' || page === 'view' || page === 'edit') {
    return <Workouts page={page} templateId={templateId} data={data} />
  }
  if (page === 'history') return <HistoryPage data={data} />
  if (page === 'exercises') return <Exercises data={data} />
  if (page === 'exercise' && exerciseId) {
    return <ExercisePage key={exerciseId} id={exerciseId} data={data} />
  }
  if (page === 'log' && workoutId) return <SportsLog key={workoutId} id={workoutId} data={data} />
  if (page === 'done' && workoutId) {
    return <SportsDone key={workoutId} id={workoutId} data={data} />
  }
  return <Main data={data} />
}

/**
 * Every exercise's thumbnail, fetched a few at a time while Sports rests, so a list or a pop-up
 * shows its drawings at once.
 */
function useThumbnailsAhead(exercises: SportsData['exercises']) {
  const { accent } = useSettings()
  const images = exercises
    .flatMap((exercise) => (exercise.deleted_at === null && exercise.image) || [])
    .join('\n')
  useEffect(() => {
    if (!images || !navigator.onLine) return
    let stale = false
    let idle = 0
    const fetchThem = () =>
      void prefetch(images.split('\n'), {
        accent,
        size: 's',
        atOnce: 3,
        stopped: () => stale,
      })
    void kept().then(() => {
      if (stale) return
      // Safari has no idle callback: a short wait does there
      if (window.requestIdleCallback) idle = window.requestIdleCallback(fetchThem)
      else idle = window.setTimeout(fetchThem, 1000)
    })
    return () => {
      stale = true
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle)
      else clearTimeout(idle)
    }
  }, [images, accent])
}

/** The coming workout's drawings, fetched once the screen is up, for a gym without signal. */
function useDrawingsAhead(templateId: string | undefined, data: SportsData) {
  const { accent } = useSettings()
  const active = activeWorkout(data.workouts)
  const slots = active
    ? slotsOf(active, data)
    : templateSlots(templateId ?? '', data.templateExercises, data.exercises)
  const images = slots.flatMap((slot) => slot.exercise.image ?? []).join('\n')
  useEffect(() => {
    if (!images || !navigator.onLine) return
    let stale = false
    void kept().then(() => {
      if (!stale) void prefetch(images.split('\n'), { accent, size: 'm' })
    })
    return () => {
      stale = true
    }
  }, [images, accent])
}

function Main({ data }: { data: SportsData }) {
  const start = useStart()
  const [opened, setOpened] = useState<string | null>(null)
  const active = activeWorkout(data.workouts)
  const next = nextTemplate(data.templates, data.plans, data.workouts, data.sets)
  useDrawingsAhead(next?.id, data)
  const upNext = () =>
    (active || next) && (
      <section className="sp-card">
        <button
          type="button"
          className="sp-head hi-open"
          onClick={() => (active ? openWorkout(active.id) : toTemplate(next!.id))}
        >
          <span className="sp-title">
            <span className="sp-label">{active ? 'In progress' : 'Up next'}</span>
            <strong>{active ? workoutName(active, data.templates) : next!.name}</strong>
          </span>
          <WorkoutBadge
            group={active ? groupOf(active, data.templates) : next!.type}
            cardio={active?.type}
          />
        </button>
        <Button
          variant="primary"
          className="sp-big"
          onClick={() => (active ? openWorkout(active.id) : void start({ templateId: next!.id }))}
        >
          {active ? 'Continue' : 'Start'}
        </Button>
        {active && (
          <Button
            variant="ghost"
            className="sp-wide"
            onClick={() => void sports.discard(active.id)}
          >
            Discard
          </Button>
        )}
      </section>
    )
  const history = () => (
    <section className="sp-card hi-recent">
      <CardHead icon={<Calendar />} title="History" />
      <HistoryList data={data} limit={RECENT} onOpen={setOpened} />
    </section>
  )
  return (
    <>
      <HomeCards
        top={<ReachedCard />}
        cards={[
          { id: 'next', name: 'Up next', node: upNext },
          { id: 'food', name: 'Food', node: () => <FoodCard /> },
          { id: 'burnt', name: 'Burnt', node: () => <BurntCard workouts={data.workouts} /> },
          {
            id: 'week',
            name: 'This week',
            node: () => <WeekCard data={data} onOpen={setOpened} />,
          },
          { id: 'history', name: 'History', node: history },
          {
            id: 'lifts',
            name: 'Lifts',
            node: (arranging) => <LiftsCard data={data} still={arranging || opened !== null} />,
          },
          { id: 'weight', name: 'Weight', node: () => <WeightCard /> },
        ]}
      />
      {opened && <WorkoutPopup data={data} id={opened} onClose={() => setOpened(null)} />}
    </>
  )
}
