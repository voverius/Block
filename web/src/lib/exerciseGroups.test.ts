import { describe, expect, it } from 'vitest'
import { browse, inMyWorkouts, NEW_VIEW, nextGroup, type ExerciseView } from './exerciseGroups'
import type { Exercise } from './types'

const of = (name: string, muscle: string, day: Exercise['day'], kit: Exercise['kit']) =>
  ({
    id: name,
    name,
    movement: name,
    muscles: [muscle],
    day,
    kit,
    deleted_at: null,
  }) as unknown as Exercise

const list = [
  of('Press', 'chest', 'Push', 'Barbell'),
  of('Fly', 'chest', 'Push', 'Cable'),
  of('Raise', 'shoulders', 'Push', 'Dumbbell'),
  of('Face pull', 'shoulders', 'Pull', 'Cable'),
  of('Row', 'back', 'Pull', 'Smith machine'),
  of('Squat', 'quads', 'Legs', 'Bodyweight'),
  of('Crunch', 'abs', 'Core', 'Other'),
]
const see = (view: Partial<ExerciseView> = {}, mine = ['Squat', 'Press', 'Row']) =>
  browse(list, { ...NEW_VIEW, ...view }, new Set(mine))
const shown = (found: ReturnType<typeof see>) =>
  found.sections.map((s) => [s.title, s.exercises.map((e) => e.name)])

describe('exercise groups', () => {
  it('opens on my workouts, headed by push, pull, legs and core', () => {
    const found = see()
    expect(found.group).toBe('mine')
    expect(shown(found)).toEqual([
      ['Push', ['Press']],
      ['Pull', ['Row']],
      ['Legs', ['Squat']],
    ])
    expect(found.sayMuscle).toBe(true)
  })

  it('lists the groups with their muscles and counts, and no lone muscle', () => {
    expect(
      see().groups.map((g) => [g.id, g.count, g.children?.map((c) => `${c.name} ${c.count}`)]),
    ).toEqual([
      ['mine', 3, undefined],
      ['Push', 3, ['Chest 2', 'Shoulders 1']],
      ['Pull', 2, ['Back 1', 'Shoulders 1']],
      ['Legs', 1, undefined],
      ['Core', 1, undefined],
    ])
  })

  it('shows a group under muscle headings and a muscle alone, saying the muscle once', () => {
    const push = see({ group: 'Push' })
    expect(shown(push)).toEqual([
      ['Chest', ['Fly', 'Press']],
      ['Shoulders', ['Raise']],
    ])
    expect(push.sayMuscle).toBe(false)
    const rear = see({ group: 'Pull:shoulders' })
    expect(shown(rear)).toEqual([[null, ['Face pull']]])
    expect(rear.sayMuscle).toBe(false)
  })

  it('narrows by equipment, counts included', () => {
    const found = see({ group: 'Pull', kits: ['Cable', 'Machine'] })
    expect(found.groups.map((g) => g.count)).toEqual([1, 1, 2, 0, 0])
    expect(shown(see({ group: 'Push', kits: ['Free weights'] }))).toEqual([
      ['Chest', ['Press']],
      ['Shoulders', ['Raise']],
    ])
    expect(see({ group: 'Core', kits: ['Bodyweight'] }).sections).toEqual([])
  })

  it('searches all, whichever group is picked', () => {
    expect(shown(see({ group: 'Core', text: 'r' })).map(([title]) => title)).toEqual([
      'Push',
      'Pull',
      'Core',
    ])
  })

  it('opens on the first group when no workout has an exercise', () => {
    expect(see({}, []).group).toBe('Push')
  })

  it('knows the exercises of live workouts', () => {
    const data = {
      templates: [
        { id: 'a', deleted_at: null },
        { id: 'b', deleted_at: 1 },
      ],
      templateExercises: [
        { template_id: 'a', exercise_id: 'Press', deleted_at: null },
        { template_id: 'a', exercise_id: 'Fly', deleted_at: 1 },
        { template_id: 'b', exercise_id: 'Row', deleted_at: null },
      ],
    } as unknown as Parameters<typeof inMyWorkouts>[0]
    expect([...inMyWorkouts(data)]).toEqual(['Press'])
  })

  it('knows which group to fetch ahead', () => {
    const { groups } = see()
    expect(nextGroup(groups, 'mine')).toBe('Push')
    expect(nextGroup(groups, 'Push:chest')).toBe('Pull')
    expect(nextGroup(groups, 'Core')).toBe('mine')
  })
})
