/** The tables and settings every target, goal and forecast is read from. */
import { useSettings } from '../data/settings'
import type { DayData } from '../lib/dayTargets'
import { useFoodData, useToday } from './foodData'
import { loaded } from './rows'

export function useDietData() {
  const tables = useFoodData()
  const { burn, goal } = useSettings()
  const data: DayData = { ...tables, burn }
  return { ready: loaded(tables), data, goal, today: useToday() }
}
