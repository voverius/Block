/** The Diet page: the goal and the diets on the left, the days ahead and fasting on the right. */
import { useState } from 'react'
import { dietAfterKeeping, foodPlan } from '../../data/foodPlan'
import { saveSettings, useSettings } from '../../data/settings'
import { weighIns } from '../../data/weighIns'
import { dayTargets, forecastFor, maintenanceOn } from '../../lib/dayTargets'
import { dietDays, dietOn } from '../../lib/dietDays'
import { addDays } from '../../lib/food'
import { goalOutlook, isReached, keepKcal, maintainState, type Goal } from '../../lib/goal'
import { drawnDate, LOOK_BACK } from '../../lib/progress'
import { DIET_COLOURS, type Diet } from '../../lib/targets'
import { uuidv7 } from '../../lib/uuid'
import { isOld, weights } from '../../lib/weights'
import { useDietData } from '../dietData'
import { SportsTabs } from '../sportsNav'
import { BurnSheet, WeighSheet } from './BurnSheet'
import { DaySheet } from './DaySheet'
import { DayStrip } from './DayStrip'
import { DietColumns } from './DietColumns'
import { DietList } from './DietList'
import { DietSheet } from './DietSheet'
import { FastingCard, FastingSheet } from './Fasting'
import { GoalCard } from './GoalCard'
import { GoalSheet } from './GoalSheet'
import { maintaining } from './text'

type Open = 'goal' | 'weigh' | 'burn' | 'fasting' | { diet: Diet } | { date: string } | null

const newDiet = (count: number, kcal: number): Diet => ({
  id: uuidv7(),
  name: '',
  colour: DIET_COLOURS[count % DIET_COLOURS.length]!,
  kcal,
  protein: { value: 1.6, unit: 'g_kg' },
  carbs: 'rest',
  fat: { value: 0.8, unit: 'g_kg' },
  fibre: { value: 30, unit: 'g' },
})

export function DietPage() {
  const { data, goal, today } = useDietData()
  const { diets, fasting, eatFrom, eatTo } = useSettings()
  const [open, setOpen] = useState<Open>(null)
  const close = () => setOpen(null)

  const scale = weights(data.watch, data.weighIns).filter((w) => w.date <= today)
  const last = scale.at(-1)
  const nowKg = last?.kg ?? null
  const nowOn = last && isOld(last.date, today) ? last.date : null
  const running = dietOn(data.phases, today)
  const kcal = dayTargets(data, today).kcal
  const held = maintenanceOn(data, today)
  const burns = held?.kcal ?? null
  const keepAt = (g: Goal) => keepKcal(g, scale, today, burns)
  const wished = goal?.mode === 'maintain' ? today : (goal?.by ?? today)
  const forecast = forecastFor(data, today, drawnDate(wished, today))
  // while maintaining, losing or building goes back to the diet from before
  const back =
    goal?.mode === 'maintain' ? dietAfterKeeping(diets, data.phases, today, goal.before) : undefined
  const planned = back?.kcal ?? kcal
  const outlookOf = (g: Goal) =>
    forecast && planned !== null ? goalOutlook(forecast, g, planned, today) : null
  const outlook = goal && outlookOf(goal)
  const holding = goal?.mode === 'maintain' ? maintainState(goal, scale, today, burns) : null
  // The watch's own average, whatever is chosen to count by.
  const from = addDays(today, -LOOK_BACK)
  const totals = data.watch
    .filter((d) => d.deleted_at === null && d.date >= from && d.date < today)
    .flatMap((d) => (d.total_kcal === null ? [] : [d.total_kcal]))
  const garmin = totals.length
    ? Math.round(totals.reduce((sum, v) => sum + v, 0) / totals.length)
    : null
  const other = (id: string) => diets.find((d) => d.id !== id)

  return (
    <div className="sp sp-full fd">
      <SportsTabs current="diet" />
      <div className="sp-scroll">
        <DietColumns
          left={
            <>
              <GoalCard
                goal={goal}
                today={today}
                kcal={outlook && !nowOn ? kcal : null}
                reachDay={outlook?.reached ?? null}
                holding={holding}
                eating={kcal}
                reached={!!goal && isReached(goal, scale, today)}
                nowKg={nowKg}
                nowOn={nowOn}
                burns={burns}
                measured={held?.from === 'measured'}
                startAt={goal ? keepAt(maintaining(goal, nowKg)) : null}
                onOpen={() => setOpen('goal')}
                onBurn={() => setOpen('burn')}
                onApply={() => {
                  if (goal && holding?.kcal != null)
                    void foodPlan.maintain(goal, holding.kcal, scale, today)
                }}
                onWeigh={
                  (data.burn.source === 'body' && nowKg === null) || (goal && nowOn)
                    ? () => setOpen('weigh')
                    : undefined
                }
                onMaintain={() => {
                  if (!goal) return
                  const next = maintaining(goal, nowKg)
                  void foodPlan.maintain(next, keepAt(next), scale, today)
                }}
              />
              <DietList
                diets={diets}
                weighIns={scale}
                today={today}
                todayId={running?.id ?? null}
                onOpen={(id) => setOpen({ diet: diets.find((d) => d.id === id)! })}
                onNew={() => setOpen({ diet: newDiet(diets.length, burns ?? 2000) })}
              />
            </>
          }
          right={
            <>
              <DayStrip
                days={dietDays(data.phases, today).map(({ date, diet }) => ({
                  date,
                  name: diet?.name ?? 'No diet',
                  colour: diet?.colour ?? 'var(--surface-3)',
                  kcal: diet?.kcal ?? null,
                }))}
                onOpen={(date) => setOpen({ date })}
              />
              <FastingCard
                on={fasting}
                from={eatFrom}
                to={eatTo}
                onToggle={(on) => void saveSettings({ fasting: on })}
                onOpen={() => setOpen('fasting')}
              />
            </>
          }
        />
      </div>
      {open === 'goal' && (
        <GoalSheet
          goal={goal}
          today={today}
          kcal={planned}
          eat={keepAt}
          nowKg={nowKg}
          outlook={outlookOf}
          onSave={(g) =>
            void (g.mode === 'maintain'
              ? foodPlan.maintain(g, keepAt(g), scale, today)
              : goal?.mode === 'maintain'
                ? foodPlan.aim(g, today)
                : foodPlan.setGoal(g, today))
          }
          onClose={close}
        />
      )}
      {open === 'weigh' && (
        <WeighSheet onSave={(kg) => void weighIns.add(today, kg)} onClose={close} />
      )}
      {open === 'burn' && (
        <BurnSheet
          burn={data.burn}
          garmin={garmin}
          onSave={(burn) => void saveSettings({ burn })}
          onClose={close}
        />
      )}
      {open === 'fasting' && (
        <FastingSheet
          from={eatFrom}
          to={eatTo}
          onSave={(a, b) => void saveSettings({ eatFrom: a % 1440, eatTo: b % 1440 })}
          onClose={close}
        />
      )}
      {open && typeof open === 'object' && 'diet' in open && (
        <DietSheet
          diet={open.diet}
          weighIns={scale}
          today={today}
          taken={diets.filter((d) => d.id !== open.diet.id).map((d) => d.name)}
          onSave={(diet) => void foodPlan.save(diet, today)}
          onDelete={
            diets.length > 1 && diets.some((d) => d.id === open.diet.id)
              ? () => void foodPlan.remove(open.diet.id, other(open.diet.id)!.id, today)
              : undefined
          }
          onClose={close}
        />
      )}
      {open && typeof open === 'object' && 'date' in open && (
        <DaySheet
          date={open.date}
          current={dietOn(data.phases, open.date)?.id ?? ''}
          diets={diets}
          onOnly={(date, id) => void foodPlan.setOnly(date, id, today)}
          onFrom={(date, id) => void foodPlan.setFrom(date, id, today)}
          onClose={close}
        />
      )}
    </div>
  )
}
