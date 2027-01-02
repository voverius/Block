import { useMemo } from 'react'
import { useNow } from '../app'
import { dayIn } from '../lib/budget'
import { planBooks } from '../lib/library/books'
import { planFilms } from '../lib/library/films'
import {
  normalizeLibrary,
  normalizeRun,
  type LibrarySettings,
  type Run,
} from '../lib/library/settings'
import { tasteModel, type Parts } from '../lib/library/taste'
import { useTable } from '../lib/sharedLive'
import type { TitleMark } from '../lib/types'
import { undoStack } from '../lib/undo'
import { useSettings } from './settings'
import { store as defaultStore, type Store } from './store'

export type MarkPatch = Partial<
  Pick<TitleMark, 'queue_pos' | 'dismissed_at' | 'got_at' | 'taste_off'>
>

/** The owner's writes: marks on titles and the Library's settings. */
export function makeLibrary(store: Store = defaultStore) {
  /** Changes a title's mark and returns what puts the changed fields back. */
  async function mark(id: string, patch: MarkPatch): Promise<() => Promise<void>> {
    const cur = await store.db.title_marks.get(id)
    const now = store.now()
    const row: TitleMark = {
      title_id: id,
      queue_pos: null,
      dismissed_at: null,
      got_at: null,
      my_rating: null,
      taste_off: null,
      created_at: now,
      ...cur,
      ...patch,
      updated_at: now,
      deleted_at: null,
    }
    await store.put('title_marks', [row])
    const before = Object.fromEntries(
      Object.keys(patch).map((k) => [k, cur?.[k as keyof MarkPatch] ?? null]),
    )
    return async () => void (await mark(id, before))
  }

  /** Puts a book at the end of the queue. */
  async function enqueue(id: string) {
    const marks = await store.db.title_marks.toArray()
    const last = Math.max(0, ...marks.map((m) => m.queue_pos ?? 0))
    return mark(id, { queue_pos: Math.max(store.now(), last + 1) })
  }

  /** Moves a queued book between the two that are around its new place. */
  async function move(id: string, before: string | undefined, after: string | undefined) {
    const at = async (other: string | undefined) =>
      other ? ((await store.db.title_marks.get(other))?.queue_pos ?? null) : null
    const [prev, next] = [await at(before), await at(after)]
    if (prev === null && next === null) return async () => {}
    const queue_pos =
      prev !== null && next !== null
        ? (prev + next) / 2
        : prev !== null
          ? prev + 1000
          : next! - 1000
    return mark(id, { queue_pos })
  }

  async function saveSettings(patch: Partial<LibrarySettings>): Promise<() => Promise<void>> {
    const cur = await store.db.library_state.get('settings')
    const was = normalizeLibrary(cur?.value)
    const now = store.now()
    const value = { ...was, ...patch }
    await store.put('library_state', [
      {
        id: 'settings',
        value,
        created_at: cur?.created_at ?? now,
        updated_at: now,
        deleted_at: null,
      },
    ])
    const before = Object.fromEntries(
      Object.keys(patch).map((k) => [k, was[k as keyof LibrarySettings]]),
    )
    return async () => void (await saveSettings(before))
  }
  return { mark, enqueue, move, saveSettings }
}

export const library = makeLibrary()

/** Runs a change and offers Undo with these words. */
export const withUndo = async (label: string, change: Promise<() => Promise<void>>) =>
  undoStack.push(label, await change, true)

/** The books and films with everything the pages list, worked out once per change. */
export function useLibrary(off: readonly (keyof Parts)[]) {
  const titles = useTable('titles')
  const rows = useTable('title_marks')
  const state = useTable('library_state')
  const { timeZone } = useSettings()
  const today = dayIn(useNow(60_000), timeZone)
  const value = (id: string) => state.find((s) => s.id === id && s.deleted_at === null)?.value
  const stored = value('settings')
  const settings = useMemo(() => normalizeLibrary(stored), [stored])
  const run: Run = normalizeRun(value('run'))
  const live = useMemo(() => titles.filter((t) => t.deleted_at === null), [titles])
  const marks = useMemo(
    () => new Map(rows.filter((m) => m.deleted_at === null).map((m) => [m.title_id, m])),
    [rows],
  )
  const model = useMemo(
    () =>
      tasteModel(
        live.filter((t) => t.kind === 'book'),
        marks,
        settings,
      ),
    [live, marks, settings],
  )
  const year = Number(today.slice(0, 4))
  const books = useMemo(
    () => planBooks(model, marks, settings, off, year),
    [model, marks, settings, off, year],
  )
  const films = useMemo(
    () =>
      planFilms(
        live.filter((t) => t.kind !== 'book'),
        marks,
        settings,
        today,
      ),
    [live, marks, settings, today],
  )
  return { books, films, marks, settings, run, today, empty: live.length === 0 }
}
export type LibraryData = ReturnType<typeof useLibrary>
