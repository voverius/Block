import { expect, it } from 'vitest'
import { gridOf } from './chart'

it('takes finer steps where a chart allows one more line', () => {
  const steps = [0.5, 1, 2]
  expect(gridOf([87.5, 89.35], steps)).toMatchObject({ bottom: 87, top: 90 })
  expect(gridOf([87.5, 89.35], steps, 4)).toMatchObject({ bottom: 87.5, top: 89.5 })
})
