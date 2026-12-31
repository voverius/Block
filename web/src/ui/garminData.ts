import { useTable } from '../lib/sharedLive'

export const useGarmin = () => ({
  watch: useTable('garmin_days'),
  activities: useTable('garmin_activities'),
})
