import type { DayState } from '../lib/routines'
import { dayWord } from '../lib/routineUi'

const DONE = '#3DB88B'

/**
 * One day of a routine (round 7). Shape carries the meaning as well as colour: a filled check
 * for done, a slashed outline for skipped, a grey cross for cancelled, a muted outline for
 * missed, a hollow circle for pending and a short dash for days not expected.
 */
export function DayDot({ state, size = 8 }: { state: DayState; size?: number }) {
  return (
    <svg
      className={`rt-dot ${state}`}
      width={size}
      height={size}
      viewBox="0 0 8 8"
      role="img"
      aria-label={dayWord(state)}
    >
      {state === 'done' && (
        <>
          <circle cx="4" cy="4" r="4" fill={DONE} />
          <path
            d="M2.2 4.1 3.5 5.3 5.9 2.8"
            fill="none"
            stroke="#0b0b0b"
            strokeWidth="1.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {state === 'skipped' && (
        <>
          <circle cx="4" cy="4" r="3.3" fill="none" stroke="#959595" strokeWidth="1" />
          <path d="M2.3 5.7 5.7 2.3" stroke="#959595" strokeWidth="1" strokeLinecap="round" />
        </>
      )}
      {state === 'cancelled' && (
        <path
          d="M1.8 1.8 6.2 6.2M6.2 1.8 1.8 6.2"
          stroke="#959595"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
      )}
      {state === 'missed' && (
        <circle cx="4" cy="4" r="3.3" fill="none" stroke="#5f5f5f" strokeWidth="1" />
      )}
      {state === 'pending' && (
        <circle cx="4" cy="4" r="3.3" fill="none" stroke="#b4b4b4" strokeWidth="1" />
      )}
      {state === 'off' && (
        <path d="M2 4h4" stroke="#5f5f5f" strokeWidth="1.2" strokeLinecap="round" />
      )}
    </svg>
  )
}
