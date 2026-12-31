/** What a workout is, at a glance: an icon and a short word. */
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  Barbell,
  Bike,
  Footprints,
  Leg,
  Mountain,
  Volleyball,
  Waves,
} from './icons'
import { cardioName } from '../lib/sports'

const GROUPS = {
  push: { word: 'Push', Icon: ArrowUpFromLine },
  pull: { word: 'Pull', Icon: ArrowDownToLine },
  legs: { word: 'Legs', Icon: Leg },
  full: { word: 'Full', Icon: Barbell },
} as const

/** By a word in the kind, so `trail_run` or a Garmin `road_cycling` find theirs. */
const CARDIO: [RegExp, typeof Activity][] = [
  [/bik|cycl|spin/i, Bike],
  [/swim|row/i, Waves],
  [/hik|stair|climb/i, Mountain],
  [/tennis|padel|football|volleyball/i, Volleyball],
  [/walk|run|treadmill/i, Footprints],
]

interface Props {
  /** A template's group: Push, Pull, Legs, Full body or any own word. */
  group?: string
  /** A cardio kind; wins over `group`. `weights` is not one. */
  cardio?: string
  compact?: boolean
  /** Said in place of the kind's own word, where that is already the row's title. */
  word?: string
}

export function WorkoutBadge({ group = '', cardio, compact, word: said }: Props) {
  const size = compact ? 14 : 16
  const kind = cardio && cardio !== 'weights' ? cardio : null
  const key = group.toLowerCase().replace(' body', '')
  const known = Object.hasOwn(GROUPS, key) ? GROUPS[key as keyof typeof GROUPS] : null
  const word = kind ? cardioName(kind) : (known?.word ?? (group || 'Workout'))
  const Icon = kind
    ? (CARDIO.find(([match]) => match.test(kind))?.[1] ?? Activity)
    : (known?.Icon ?? Barbell)
  const tone = kind ? 'cardio' : known ? key : 'own'
  return (
    <span className={`wb wb-${tone}${compact ? ' wb-compact' : ''}`}>
      <Icon size={size} aria-hidden />
      <span className="wb-word">{said ?? word}</span>
    </span>
  )
}
