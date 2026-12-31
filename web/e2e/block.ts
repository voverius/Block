import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'

type Row = Record<string, unknown>

/** The server seen past the app: what another device would send and receive. */
export class Server {
  constructor(
    private readonly request: APIRequestContext,
    /** Whose data, on an install that serves several people. */
    private readonly person?: string,
  ) {}

  /** The same server, seen as that person. */
  as(person: string): Server {
    return new Server(this.request, person)
  }

  private headers(): Record<string, string> {
    return this.person ? { 'X-Block-Person': this.person } : {}
  }

  async minBuild(): Promise<number> {
    return ((await (await this.request.get('/api/health')).json()) as { min_build: number })
      .min_build
  }

  /** Pushes rows as a client of the given build (the served one by default). */
  async push(changes: Record<string, Row[]>, build?: number) {
    const now = Date.now()
    const stamped = Object.fromEntries(
      Object.entries(changes).map(([table, rows]) => [
        table,
        rows.map((row) => ({ created_at: now, updated_at: now, ...row })),
      ]),
    )
    return this.request.post('/api/sync', {
      headers: {
        ...this.headers(),
        'X-Block-Build': String(build ?? (await this.minBuild())),
      },
      data: { changes: stamped },
    })
  }

  /** Changes a setting, as another device of the same person does. */
  async set(id: string, value: unknown): Promise<void> {
    expect((await this.push({ settings: [{ id, value }] })).status()).toBe(200)
  }

  async rows(table: string): Promise<Row[]> {
    const res = await this.request.get('/api/sync?since=0', { headers: this.headers() })
    const { changes } = (await res.json()) as { changes: Record<string, Row[]> }
    return (changes[table] ?? []).filter((row) => row.deleted_at === null)
  }

  /** Waits until a row of the table matches: a change made in the app has reached the server. */
  async waitFor(table: string, match: (row: Row) => boolean): Promise<Row> {
    let found: Row | undefined
    await expect
      .poll(async () => !!(found = (await this.rows(table)).find(match)), { timeout: 15_000 })
      .toBe(true)
    return found!
  }

  /** A space with one list, named for the test so tests never meet each other's data. */
  async list(name: string): Promise<{ space: string; list: string; hash: string }> {
    const space = randomUUID()
    const list = randomUUID()
    const res = await this.push({
      containers: [
        { id: space, name: `${name} space`, source_kind: 'space', position: 1 },
        { id: list, parent_id: space, name: `${name} list`, source_kind: 'list', position: 1 },
      ],
    })
    expect(res.status()).toBe(200)
    return { space, list, hash: `#/folders/list/${list}` }
  }

  async task(list: string, name: string, more: Row = {}): Promise<string> {
    const id = randomUUID()
    const res = await this.push({ items: [{ id, container_id: list, name, ...more }] })
    expect(res.status()).toBe(200)
    return id
  }
}

/** A name no other test or earlier run uses. */
export const unique = (name: string) => `${name} ${randomUUID().slice(0, 8)}`

/** Records everything a page reports as broken. */
export function watch(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`page error: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  })
  return errors
}

/** Tests get the `server`, and fail when their page logged an error. */
export const test = base.extend<{ server: Server; errors: string[] }>({
  server: async ({ request }, provide) => {
    await provide(new Server(request))
  },
  errors: [
    async ({ page }, provide) => {
      const errors = watch(page)
      await provide(errors)
      expect(errors, 'errors logged by the page').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }
