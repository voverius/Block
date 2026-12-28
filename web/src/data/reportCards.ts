import {
  KIND_LABEL,
  cardConfigOf,
  cardKind,
  defaultCards,
  levelsOf,
  pairCardId,
  periodKey,
  type CardConfig,
} from '../lib/reportCards'
import type { DateSpec } from '../lib/reportRange'
import type { ReportCard } from '../lib/types'
import type { BlockDB } from './db'
import type { Store } from './store'

/** Live cards in dashboard order. */
export async function liveCards(db: BlockDB): Promise<ReportCard[]> {
  return (await db.report_cards.toArray())
    .filter((c) => c.deleted_at === null)
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
}

/** Every card, deleted ones included: a removed year is remembered by its deleted cards. */
export const allCards = (db: BlockDB): Promise<ReportCard[]> => db.report_cards.toArray()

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

  const remove = (id: string) => store.remove('report_cards', id)
  const ofPeriod = async (key: string) =>
    (await liveCards(db)).filter((c) => periodKey(cardConfigOf(c).date) === key)

  /** Puts in the period's missing cards (Overall, By Project); a present one is left alone. */
  async function addPeriod(spec: DateSpec) {
    const have = new Set((await ofPeriod(periodKey(spec))).map((c) => cardKind(cardConfigOf(c))))
    for (const kind of ['overall', 'project'] as const) {
      if (have.has(kind)) continue
      await add(
        `${periodKey(spec)} - ${KIND_LABEL[kind]}`,
        {
          levels: levelsOf(kind),
          date: spec,
        },
        pairCardId(spec, kind),
      )
    }
  }

  /** Moves both cards of a period to another one; into an existing period they merge. */
  async function changePeriod(key: string, spec: DateSpec) {
    if (periodKey(spec) === key) return
    const cards = await ofPeriod(key)
    if ((await ofPeriod(periodKey(spec))).length) {
      for (const c of cards) await remove(c.id)
    } else {
      for (const c of cards) {
        await store.update('report_cards', c.id, { config: { ...cardConfigOf(c), date: spec } })
      }
    }
    await addPeriod(spec)
  }

  /** Removes both cards of a period. */
  async function removePeriod(key: string) {
    for (const c of await ofPeriod(key)) await remove(c.id)
  }

  /** Removes a dashboard section: its stored periods, or a year that was never stored. */
  async function removeSection(keys: string[], spec: DateSpec) {
    if (keys.length === 0) {
      await addPeriod(spec)
      await removePeriod(periodKey(spec))
    }
    for (const k of keys) await removePeriod(k)
  }

  return { add, remove, addPeriod, changePeriod, removePeriod, removeSection }
}
