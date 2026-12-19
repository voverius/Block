import { defaultCards, parseConfig, type CardConfig } from '../lib/reportCards'
import type { ReportCard } from '../lib/types'
import type { BlockDB } from './db'
import type { Store } from './store'

/** Live cards in dashboard order. */
export async function liveCards(db: BlockDB): Promise<ReportCard[]> {
  return (await db.report_cards.toArray())
    .filter((c) => c.deleted_at === null)
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
}

/** Puts ClickUp's default card set in when the table has no row at all (deleted ones count). */
export async function seedDefaultCards(store: Store, now = Date.now()): Promise<boolean> {
  if ((await store.db.report_cards.count()) > 0) return false
  await store.put(
    'report_cards',
    defaultCards().map((s, i) => ({
      id: s.id,
      title: s.title,
      position: i + 1,
      config: s.config,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    })),
  )
  return true
}

export function makeReportCards(store: Store, now: () => number = Date.now) {
  const { db } = store

  async function add(title: string, config: CardConfig, newId: string): Promise<ReportCard> {
    const last = (await liveCards(db)).at(-1)?.position ?? 0
    const t = now()
    const card: ReportCard = {
      id: newId,
      title,
      position: last + 1,
      config,
      created_at: t,
      updated_at: t,
      deleted_at: null,
    }
    await store.put('report_cards', [card])
    return card
  }

  const rename = (id: string, title: string) => store.update('report_cards', id, { title })
  const configure = (id: string, config: CardConfig) => store.update('report_cards', id, { config })
  const remove = (id: string) => store.remove('report_cards', id)

  /** A copy placed right after the original. */
  async function duplicate(id: string, newId: string): Promise<ReportCard | undefined> {
    const cards = await liveCards(db)
    const at = cards.findIndex((c) => c.id === id)
    if (at < 0) return undefined
    const src = cards[at]!
    const next = cards[at + 1]
    const t = now()
    const copy: ReportCard = {
      ...src,
      id: newId,
      title: `${src.title} (copy)`,
      config: parseConfig(src.config),
      position: next ? (src.position + next.position) / 2 : src.position + 1,
      created_at: t,
      updated_at: t,
    }
    delete copy.rev
    await store.put('report_cards', [copy])
    return copy
  }

  /** Moves a card to `index` among the live cards; only that card's position is written. */
  async function moveTo(id: string, index: number) {
    const cards = (await liveCards(db)).filter((c) => c.id !== id)
    const target = Math.max(0, Math.min(index, cards.length))
    const prev = cards[target - 1]?.position
    const next = cards[target]?.position
    const position =
      prev === undefined ? (next ?? 1) - 1 : next === undefined ? prev + 1 : (prev + next) / 2
    await store.update('report_cards', id, { position })
  }

  return { add, rename, configure, remove, duplicate, moveTo }
}
