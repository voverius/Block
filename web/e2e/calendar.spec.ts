import type { Page } from '@playwright/test'
import { expect, test, unique } from './block'

const main = (page: Page) => page.locator('main.content:visible')

/** The time grid's scroll position and size. */
const grid = (page: Page) =>
  main(page)
    .locator('.fc-timegrid-slots')
    .evaluate((slots) => {
      const scroller = slots.closest('.fc-scroller')!
      return {
        top: Math.round(scroller.scrollTop),
        client: scroller.clientHeight,
        height: scroller.scrollHeight,
      }
    })

/** The grid once its hour height has been measured: two equal readings in a row. */
async function settled(page: Page) {
  let last = ''
  await expect
    .poll(async () => {
      const previous = last
      last = JSON.stringify(await grid(page))
      return previous === last
    })
    .toBe(true)
  return grid(page)
}

const firstDay = (page: Page) =>
  main(page).locator('.fc-timegrid-col[data-date]').first().getAttribute('data-date')

async function open(page: Page, app: 'Overview' | 'Calendar' | 'Budget') {
  const bar = page.getByRole('navigation', { name: 'Apps' })
  const phone = page.viewportSize()!.width < 768
  // The phone shows the pages of the group you are in.
  if (phone)
    await bar
      .getByRole('button', { name: app === 'Budget' ? 'Money' : 'Plan', exact: true })
      .click()
  const pages = phone ? page.locator('.bn-strip') : bar
  await pages.getByRole('button', { name: app, exact: true }).click()
}

test('one now line crosses the blocks and lets clicks through', async ({ page, server }) => {
  const { list } = await server.list(unique('Line'))
  const name = unique('Under the line')
  const start = Date.parse('2027-03-10T10:00:00+01:00')
  await server.task(list, name, {
    start_at: start,
    due_at: start + 2 * 3_600_000,
    start_has_time: 1,
    due_has_time: 1,
  })
  await page.clock.setFixedTime(start + 3_600_000)
  await page.goto('/#/calendar')
  await expect(main(page).locator('.fc-event', { hasText: name })).toBeVisible()
  const line = main(page).locator('.fc-timegrid-now-indicator-line')
  await expect(line).toHaveCount(1)
  // the gutter shows hours only, never the current time
  await expect(main(page).locator('.fc-timegrid-now-indicator-arrow:visible')).toHaveCount(0)
  const box = (await main(page).locator('.fc-event', { hasText: name }).boundingBox())!
  const at = (await line.boundingBox())!
  expect(at.y).toBeGreaterThan(box.y)
  expect(at.y).toBeLessThan(box.y + box.height)
  // Painted above the block: with clicks allowed for a moment, the line itself is hit.
  const onTop = await line.evaluate(
    (el: HTMLElement, x) => {
      el.style.pointerEvents = 'auto'
      const hit = document.elementFromPoint(x, el.getBoundingClientRect().top + 0.5)
      el.style.pointerEvents = ''
      return hit === el
    },
    box.x + box.width / 2,
  )
  expect(onTop).toBe(true)
  const hit = await page.evaluate(
    ([x, y]) => !!document.elementFromPoint(x!, y!)?.closest('.fc-event'),
    [box.x + box.width / 2, at.y + 1],
  )
  expect(hit).toBe(true)
})

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'the rail and the toolbar zoom are desktop only')

  test('zooms out to the whole day and no further', async ({ page }) => {
    await page.goto('/#/calendar')
    const out = main(page).getByRole('button', { name: 'Zoom out' })
    const fit = await settled(page)
    let previous = fit.height
    while (await out.isEnabled()) {
      await out.click()
      await expect.poll(async () => (await grid(page)).height).toBeLessThan(previous)
      previous = (await grid(page)).height
    }
    const day = await grid(page)
    expect(day.height).toBeLessThanOrEqual(day.client + 1)
    expect(day.top).toBe(0)
  })

  test('opens on 6:00 to 20:00 whatever the working hours', async ({ page, server }) => {
    const hours = (start: number, end: number) => server.set('workHours', { start, end })
    try {
      for (const [from, to] of [
        [540, 1020],
        [420, 1080],
      ] as const) {
        await hours(from, to)
        await page.goto('about:blank')
        await page.goto('/#/calendar')
        const edges = main(page).locator('.fc-timegrid-slot-label.wk-edge')
        await expect(edges).toHaveText([`${from / 60}:00`, `${to / 60}:00`])
        const { top, client, height } = await settled(page)
        expect(Math.abs(top - (height * 6) / 24)).toBeLessThan(4)
        expect(Math.abs(client - (height * 14) / 24)).toBeLessThan(4)
      }
    } finally {
      await hours(420, 1080)
    }
  })

  test('Fit goes back to the window after scrolling away', async ({ page }) => {
    await page.goto('/#/calendar')
    const fit = await settled(page)
    await main(page).locator('.fc-timegrid-slots').hover()
    await page.mouse.wheel(0, -2000)
    await expect.poll(async () => (await grid(page)).top).toBe(0)
    await main(page).getByRole('button', { name: 'Zoom: fit' }).click()
    await expect.poll(async () => (await grid(page)).top).toBe(fit.top)
  })

  test('a tab comes back with its period, zoom and scroll', async ({ page }) => {
    await page.goto('/#/calendar')
    const next = main(page).locator('[aria-label^="Next"]')
    await next.click()
    await next.click()
    await main(page).getByRole('button', { name: 'Zoom in' }).click()
    await main(page).locator('.fc-timegrid-slots').hover()
    await page.mouse.wheel(0, 200)
    await page.waitForTimeout(500)
    const before = { day: await firstDay(page), grid: await settled(page) }
    await open(page, 'Budget')
    await open(page, 'Calendar')
    await expect
      .poll(async () => ({ day: await firstDay(page), grid: await grid(page) }))
      .toEqual(before)
  })

  test('the Overview keeps its own zoom and picked day', async ({ page }) => {
    await page.goto('/#/calendar')
    const calendar = await settled(page)
    await open(page, 'Overview')
    await main(page).locator('[aria-label^="Next"]').first().click()
    await main(page).getByRole('button', { name: 'Zoom in' }).click()
    await page.waitForTimeout(500)
    const before = { day: await firstDay(page), grid: await settled(page) }
    await open(page, 'Calendar')
    await expect.poll(async () => (await grid(page)).height).toBe(calendar.height)
    await open(page, 'Overview')
    await expect
      .poll(async () => ({ day: await firstDay(page), grid: await grid(page) }))
      .toEqual(before)
  })
})

/** A Thursday night, two minutes before midnight. */
const EVE = new Date('2027-03-11T23:58:00+01:00')

test.describe('the calendar and the date', () => {
  test.skip(({ isMobile }) => isMobile, 'view keys and the rail are desktop only')

  test('a view switched to after another tab holds today', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2027-03-11T12:00:00+01:00'))
    await page.goto('/#/calendar')
    await settled(page)
    await page.keyboard.press('m')
    await expect(main(page).locator('.fc-dayGridMonth-view')).toBeVisible()
    await open(page, 'Budget')
    await open(page, 'Calendar')
    await page.keyboard.press('w')
    await expect(main(page).locator('.fc-timegrid-col[data-date="2027-03-11"]')).toBeVisible()
    await page.keyboard.press('d')
    await expect.poll(() => firstDay(page)).toBe('2027-03-11')
  })

  test('midnight moves today on, open or away, and leaves a picked day', async ({ page }) => {
    await page.clock.install({ time: EVE })
    await page.goto('/#/calendar')
    await settled(page)
    await page.keyboard.press('d')
    await expect.poll(() => firstDay(page)).toBe('2027-03-11')
    await page.clock.fastForward('03:00')
    await expect.poll(() => firstDay(page)).toBe('2027-03-12')

    await open(page, 'Budget')
    await page.clock.fastForward('24:00:00')
    await open(page, 'Calendar')
    await expect.poll(() => firstDay(page)).toBe('2027-03-13')

    const next = main(page).locator('[aria-label^="Next"]')
    await next.click()
    await next.click()
    await expect.poll(() => firstDay(page)).toBe('2027-03-15')
    await page.clock.fastForward('24:00:00')
    await page.waitForTimeout(500)
    expect(await firstDay(page)).toBe('2027-03-15')
  })

  test('a day picked ahead on the Overview is today once it arrives', async ({ page }) => {
    await page.clock.install({ time: EVE })
    await page.goto('/#/calendar')
    await open(page, 'Overview')
    await main(page).locator('[aria-label^="Next"]').first().click()
    await expect.poll(() => firstDay(page)).toBe('2027-03-12')
    await page.clock.fastForward('03:00')
    await page.clock.fastForward('24:00:00')
    await expect.poll(() => firstDay(page)).toBe('2027-03-13')
  })
})

test.describe('the calendar and a day in hand', () => {
  test.skip(({ isMobile }) => isMobile, 'view keys and the rail are desktop only')

  test('a day picked inside the week, or passed by midnight, survives a tab', async ({ page }) => {
    await page.clock.install({ time: EVE })
    await page.goto('/#/calendar')
    await settled(page)
    await page.keyboard.press('w')
    await main(page)
      .getByRole('button', { name: /choose a date/ })
      .click()
    await page
      .getByRole('dialog', { name: 'Choose a date' })
      .getByRole('gridcell', { name: /\b9 Mar/ })
      .click()
    await open(page, 'Budget')
    await open(page, 'Calendar')
    await page.keyboard.press('d')
    await expect.poll(() => firstDay(page)).toBe('2027-03-09')

    // back to today without leaving the week: the pick is forgotten
    await page.keyboard.press('w')
    const date = main(page).getByRole('button', { name: /choose a date/ })
    const picker = page.getByRole('dialog', { name: 'Choose a date' })
    await date.click()
    await picker.getByRole('gridcell', { name: /\b9 Mar/ }).click()
    await main(page).getByRole('button', { name: 'Today', exact: true }).click()
    await open(page, 'Budget')
    await open(page, 'Calendar')
    await page.keyboard.press('d')
    await expect.poll(() => firstDay(page)).toBe('2027-03-11')

    await page.keyboard.press('w')
    await page.clock.fastForward('03:00')
    await open(page, 'Budget')
    await open(page, 'Calendar')
    await page.keyboard.press('d')
    await expect.poll(() => firstDay(page)).toBe('2027-03-12')
  })

  test('midnight waits for an open create form', async ({ page }) => {
    await page.clock.install({ time: EVE })
    await page.goto('/#/calendar')
    await settled(page)
    await page.keyboard.press('d')
    await expect.poll(() => firstDay(page)).toBe('2027-03-11')
    await main(page).locator('.fc-timegrid-body').click()
    const form = page.locator('.qc')
    await expect(form).toBeVisible()
    await page.clock.fastForward('03:00')
    await page.waitForTimeout(500)
    expect(await firstDay(page)).toBe('2027-03-11')
    await page.keyboard.press('Escape')
    await expect(form).toHaveCount(0)
    await expect.poll(() => firstDay(page)).toBe('2027-03-12')
  })
})

test('a phone opens the calendar at now with the top bar in place', async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 768, 'phones only')
  await page.clock.setFixedTime(Date.parse('2027-03-10T18:30:00+01:00'))
  await page.goto('/#/calendar')
  // The calendar scrolls itself down to now: that is not the reader scrolling.
  expect((await settled(page)).top).toBeGreaterThan(64)
  await page.waitForTimeout(300)
  await expect(page.getByRole('banner')).not.toHaveClass(/\baway\b/)
})

test('Month colours weekends and chosen public holidays like Week does', async ({
  page,
  server,
}) => {
  await server.set('holidays', 'none')
  await page.clock.setFixedTime(Date.parse('2027-01-13T12:00:00+01:00'))
  await page.goto('/#/calendar')
  await expect(main(page).locator('.fc')).toBeVisible()
  await page.keyboard.press('m')
  const number = (day: string) =>
    main(page).locator(`.fc-daygrid-day[data-date="${day}"] .fc-daygrid-day-number`)
  const colour = (day: string) => number(day).evaluate((el) => getComputedStyle(el).color)
  await expect(number('2027-01-06')).toBeVisible()
  await expect(number('2027-01-06')).not.toHaveAttribute('title')
  // Chosen on another device, while the calendar is open here.
  await server.set('holidays', 'malaga')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(number('2027-01-06')).toHaveAttribute('title', 'Reyes')
  const [plain, holiday, saturday, sunday] = await Promise.all(
    ['2027-01-07', '2027-01-06', '2027-01-09', '2027-01-10'].map(colour),
  )
  expect(holiday).toBe(sunday)
  expect(new Set([plain, saturday, sunday]).size).toBe(3)
  const heads = main(page).locator('.fc-col-header-cell')
  const head = (i: number) =>
    heads.nth(i).evaluate((el) => getComputedStyle(el.querySelector('.dow')!).color)
  expect(await head(5)).toBe(saturday)
  expect(await head(6)).toBe(sunday)
})
