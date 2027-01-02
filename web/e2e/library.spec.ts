import type { Page } from '@playwright/test'
import { expect, test, unique } from './block'

const main = (page: Page) => page.locator('main.content:visible')

test('a run sent by an agent shows up, and the queue reaches the server', async ({
  page,
  request,
  server,
}) => {
  const [first, second, film] = [unique('First'), unique('Second'), unique('Film')]
  const book = (t: string, gr: number) => ({ id: t, t, a: 'Ann', st: 'owned', au: true, gr, n: 9 })
  const sent = await request.put('/api/agent/library/books?allow_shrink=true', {
    data: { catalogue: { a: { books: [book(first, 4.6), book(second, 4.5)] } } },
  })
  expect(await sent.json()).toMatchObject({ added: 2 })
  const films = [{ id: film, t: film, ty: 'm', gr: 8.1, n: 9000, wl: 1 }]
  await request.put('/api/agent/library/films?allow_shrink=true', { data: films })

  await page.goto('/#/library/books')
  await main(page)
    .getByRole('button', { name: `Add ${first} to your queue` })
    .click()
  await main(page)
    .getByRole('button', { name: `Add ${second} to your queue` })
    .click()
  await main(page).getByRole('button', { name: 'Home', exact: true }).click()
  await expect(page).toHaveURL(/#\/library$/)
  const queue = main(page).locator('section', { hasText: 'Your queue' }).locator('.lb-name')
  await expect(queue).toHaveText([first, second])
  await main(page)
    .getByRole('button', { name: `Move ${second}: drag` })
    .press('ArrowUp')
  await expect(queue).toHaveText([second, first])
  const grip = await main(page)
    .getByRole('button', { name: `Move ${second}: drag` })
    .boundingBox()
  await page.mouse.move(grip!.x + 10, grip!.y + 20)
  await page.mouse.down()
  await page.mouse.move(grip!.x + 10, grip!.y + 300, { steps: 5 })
  await page.mouse.up()
  await expect(queue).toHaveText([first, second])
  const at = async (id: string) =>
    (await server.waitFor('title_marks', (row) => row.title_id === id)).queue_pos as number
  await expect.poll(async () => (await at(first)) < (await at(second))).toBe(true)

  await main(page).getByRole('button', { name: 'TV', exact: true }).click()
  await main(page).getByRole('button', { name: 'Get', exact: true }).click()
  await main(page).getByRole('button', { name: 'Ranking' }).click()
  const address = main(page).getByLabel('Jellyseerr address')
  await address.fill('seerr.example.org/')
  await address.press('Enter')
  await main(page).getByRole('button', { name: 'TV', exact: true }).click()
  await main(page).getByRole('button', { name: 'Get', exact: true }).click()
  await expect(
    main(page).getByRole('link', { name: `Open ${film} in Jellyseerr` }),
  ).toHaveAttribute('href', /^http:\/\/seerr\.example\.org\/search\?query=imdb%3A/)
  await main(page)
    .getByRole('button', { name: `${film} is not for me` })
    .click()
  await expect(main(page).getByText(film)).toHaveCount(0)
  await page.getByRole('button', { name: /^Undo/ }).last().click()
  await expect(main(page).getByText(film)).toBeVisible()
})

test('Read keeps the card and adds the stars, the date and the overview', async ({
  page,
  request,
}) => {
  const [liked, other] = [unique('Liked'), unique('Other')]
  const read = (t: string, my: number, dr: string) => ({ id: t, t, a: 'Ann', st: 'read', my, dr })
  await request.put('/api/agent/library/books?allow_shrink=true', {
    data: {
      catalogue: { a: { books: [read(liked, 5, '2021-03-04'), read(other, 2, '2020-01-02')] } },
    },
  })
  const facts = [{ id: liked, started_on: '2021-02-01', read_as: 'audio' }]
  await request.patch('/api/agent/library/facts', { data: { facts } })

  await page.goto('/#/library')
  await main(page).getByRole('button', { name: 'Read', exact: true }).click()
  await expect(page).toHaveURL(/#\/library\/read$/)
  const card = main(page).locator('.lb-card', { hasText: liked })
  await expect(card).toContainText('2021-03-04')
  await expect(card.getByText('your rating 5 of 5')).toBeAttached()
  await expect(card.getByRole('img', { name: 'Audiobook' })).toBeVisible()
  await main(page)
    .getByRole('button', { name: /^Overview/ })
    .click()
  await main(page).getByRole('button', { name: '2021', exact: true }).click()
  await expect(main(page).getByText('Your best')).toBeVisible()
  await page.getByPlaceholder('Search books').fill(liked)
  await expect(main(page).locator('.lb-card')).toHaveCount(1)
})

test('one effect of a rating can be switched off for that book', async ({
  page,
  request,
  server,
}) => {
  const disliked = unique('Disliked')
  const reads = Array.from({ length: 12 }, (_, i) => ({
    id: `${disliked}${i}`,
    t: `${disliked} ${i}`,
    a: i % 2 ? 'Good' : 'Bad',
    st: 'read',
    g: [i % 2 ? 'Fantasy' : 'Horror', ...(i === 10 ? ['Ghosts'] : [])],
    my: i % 2 ? 5 : 1,
    gr: 4,
    n: 100,
    dr: `2021-01-${10 + i}`,
  }))
  await request.put('/api/agent/library/books?allow_shrink=true', {
    data: { catalogue: { a: { books: reads } } },
  })
  await page.goto('/#/library/read')
  const card = main(page).locator('.lb-card', { hasText: `${disliked} 10` })
  await card.locator('.lb-main').click()
  const effect = card.locator('.lb-effect', { hasText: 'Ghosts' })
  await expect(effect).toHaveAttribute('aria-pressed', 'true')
  await effect.click()
  await expect(effect).toHaveAttribute('aria-pressed', 'false')
  const row = await server.waitFor(
    'title_marks',
    (r) => r.title_id === `${disliked}10` && r.taste_off !== null,
  )
  expect(row.taste_off).toEqual(['genre:Ghosts'])
})

test('a genre narrows the list from a card, the search and the picker', async ({
  page,
  request,
}) => {
  const [mind, war] = [unique('Mind'), unique('War')]
  const book = (t: string, g: string) => ({ id: t, t, a: 'Ann', st: 'owned', g: [g], gr: 4, n: 9 })
  await request.put('/api/agent/library/books?allow_shrink=true', {
    data: { catalogue: { a: { books: [book(mind, 'Mental Health'), book(war, 'War')] } } },
  })
  await page.goto('/#/library/books')
  const cards = main(page).locator('.lb-card')
  await expect(cards).toHaveCount(2)
  await cards.filter({ hasText: mind }).locator('.lb-main').click()
  await cards.getByRole('button', { name: 'Mental Health' }).click()
  await expect(cards).toHaveCount(1)
  await main(page).getByRole('button', { name: 'Genre: Mental Health' }).click()
  await page.getByRole('option', { name: /^All genres/ }).click()
  await expect(cards).toHaveCount(2)
  await main(page).getByRole('button', { name: 'Genre: All genres' }).click()
  await expect(page.getByRole('option', { name: /^War/ })).toHaveCount(0)
  await page.getByRole('button', { name: 'Goodreads', exact: true }).click()
  await page.getByRole('option', { name: /^War/ }).click()
  await expect(cards.filter({ hasText: war })).toHaveCount(1)
  await expect(cards).toHaveCount(1)
  await page.getByPlaceholder('Search books').fill('ment')
  await main(page)
    .getByRole('button', { name: /^Mental Health/ })
    .click()
  await expect(cards.filter({ hasText: mind })).toHaveCount(1)
})

test('in the Library the search of the header finds books, and everything elsewhere', async ({
  page,
  request,
}) => {
  const [here, film] = [unique('Here'), unique('Film')]
  const book = { id: here, t: here, a: 'Ann', st: 'read', my: 4 }
  await request.put('/api/agent/library/books?allow_shrink=true', {
    data: { catalogue: { a: { books: [book] } } },
  })
  const films = [{ id: film, t: film, ty: 'm', gr: 8.1, n: 9000, wl: 1 }]
  await request.put('/api/agent/library/films?allow_shrink=true', { data: films })
  await page.goto('/#/library')
  const field = page.getByPlaceholder('Search books')
  await field.fill(here)
  await expect(main(page).locator('.lb-card')).toHaveCount(1)
  await page.getByRole('button', { name: 'Clear search' }).click()
  await expect(main(page).getByText('Reading now')).toBeVisible()
  await field.fill(here)
  await main(page).getByRole('button', { name: 'TV', exact: true }).click()
  await expect(page.getByPlaceholder('Search movies and shows')).toHaveValue('')
  await page.getByPlaceholder('Search movies and shows').fill(film)
  await expect(main(page).locator('.lb-card')).toHaveCount(1)
  await page.goto('/#/calendar')
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeVisible()
  await expect(page.getByPlaceholder('Search movies and shows')).toHaveCount(0)
})

test('the filter narrows the books by length and year', async ({ page, request }) => {
  const [short, long, plain] = [unique('Short'), unique('Long'), unique('Plain')]
  const book = (t: string, more: object) => ({ id: t, t, a: 'Ann', st: 'owned', gr: 4, ...more })
  await request.put('/api/agent/library/books?allow_shrink=true', {
    data: {
      catalogue: {
        a: {
          books: [
            book(short, { pg: 120, yr: new Date().getFullYear() }),
            book(long, { pg: 800, yr: 1990 }),
            book(plain, {}),
          ],
        },
      },
    },
  })
  await page.goto('/#/library/books')
  const cards = main(page).locator('.lb-card')
  await expect(cards).toHaveCount(3)
  const choose = async (label: string, option: string | RegExp) => {
    await page.getByRole('button', { name: 'Filter', exact: true }).click()
    await page.getByLabel(label).click()
    await page.getByRole('option', { name: option }).click()
    await page.keyboard.press('Escape')
  }
  await choose('Length', 'Under 300 pages')
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText(short)
  await choose('Length', 'Any length')
  await choose('Released', /^Before/)
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText(long)
})

test('the phone header stays while its search is in use', async ({ page, request, isMobile }) => {
  test.skip(!isMobile, 'only a phone’s header leaves')
  const name = unique('Many')
  const books = Array.from({ length: 30 }, (_, i) => `${name} ${i}`).map((t) => ({
    ...{ id: t, t, a: 'Ann' },
    ...{ st: 'owned', gr: 4, n: 9 },
  }))
  await request.put('/api/agent/library/books?allow_shrink=true', {
    data: { catalogue: { a: { books } } },
  })
  await page.goto('/#/library/books')
  const header = page.getByRole('banner')
  const field = page.getByPlaceholder('Search books')
  await expect(main(page).locator('.lb-card').nth(5)).toBeVisible()
  await field.tap()
  await field.fill(name)
  await page.mouse.move(180, 500)
  const scrolled = () =>
    main(page)
      .locator('.view')
      .evaluate((view) => view.scrollTop)
  await page.mouse.wheel(0, 600)
  await expect.poll(scrolled).toBeGreaterThan(300)
  await expect(header).not.toHaveClass(/away/)
  await field.press('End')
  await field.pressSequentially(' 1')
  await expect(field).toHaveValue(`${name} 1`)
  await expect(field).toBeInViewport()
  // Empty and left alone, it goes with the header again.
  await page.getByRole('button', { name: 'Clear search' }).click()
  await field.blur()
  await page.mouse.move(180, 500)
  await page.mouse.wheel(0, 900)
  await expect(header).toHaveClass(/away/)
})
