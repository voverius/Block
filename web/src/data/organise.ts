import { useEffect, useState } from 'react'
import { store as defaultStore, type Store } from './store'
import { BUILD_ID } from '../lib/build'
import {
  ORGANISE_PREFIX,
  organiseKey,
  planApply,
  planUndo,
  type Conflict,
  type OrganiseRecord,
} from '../lib/organise'
import type { BudgetSetting } from '../lib/types'

export type ApplyResult =
  | { kind: 'applied'; record: OrganiseRecord }
  | { kind: 'done' | 'missing' | 'stale-build' }
  | { kind: 'blocked'; reason: string }

export interface UndoResult {
  kind: 'undone' | 'nothing'
  conflicts: Conflict[]
}

/** True when the server's write lock is on and this build is not locked out by it. */
export const isCurrentBuild = (minBuild: number | null, build = BUILD_ID) =>
  minBuild !== null && minBuild > 0 && build >= minBuild

/** The server's minimum writing build from /api/health; null when it cannot be read (offline). */
export async function fetchMinBuild(): Promise<number | null> {
  try {
    const r = await fetch('/api/health', { cache: 'no-store' })
    const n = r.ok ? ((await r.json()) as { min_build?: unknown }).min_build : null
    return typeof n === 'number' ? n : null
  } catch {
    return null
  }
}

/** Reads the lock fresh each call (organising is rare). */
export const onCurrentBuild = async () => isCurrentBuild(await fetchMinBuild())

/** Whether to offer organising: false until the server has confirmed this build is current. */
export function useCurrentBuild(): boolean {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    let live = true
    void onCurrentBuild().then((v) => live && setOk(v))
    return () => {
      live = false
    }
  }, [])
  return ok
}

const isRecord = (v: unknown): v is OrganiseRecord =>
  !!v && typeof v === 'object' && (v as OrganiseRecord).v === 1

/** The organisation records (one per yearly parent), synced in `budget_settings`. */
export function organiseRecords(rows: BudgetSetting[]): OrganiseRecord[] {
  return rows
    .filter((r) => r.id.startsWith(ORGANISE_PREFIX) && r.deleted_at === null && isRecord(r.value))
    .map((r) => r.value as OrganiseRecord)
}

export function makeOrganise(
  store: Store = defaultStore,
  now: () => number = Date.now,
  currentBuild: () => boolean | Promise<boolean> = onCurrentBuild,
) {
  const stamp = async (rec: OrganiseRecord, t: number): Promise<BudgetSetting> => {
    const cur = await store.db.budget_settings.get(organiseKey(rec.parentId))
    return {
      id: organiseKey(rec.parentId),
      value: rec,
      created_at: cur?.created_at ?? t,
      updated_at: t,
      deleted_at: null,
    }
  }
  const load = async (parentId: string) => {
    const v = (await store.db.budget_settings.get(organiseKey(parentId)))?.value
    return isRecord(v) ? v : undefined
  }

  /** Detaches the parent's direct sessions and archives it; a repeat run writes nothing. */
  async function apply(parentId: string): Promise<ApplyResult> {
    if (!(await currentBuild())) return { kind: 'stale-build' }
    const t = now()
    const plan = planApply(
      parentId,
      await store.db.items.toArray(),
      await store.db.time_entries.toArray(),
      t,
    )
    if (plan.kind === 'blocked') return { kind: 'blocked', reason: plan.reason ?? '' }
    if (plan.kind !== 'plan') return { kind: plan.kind }
    await store.putAll({ items: plan.items, budget_settings: [await stamp(plan.record, t)] })
    return { kind: 'applied', record: plan.record }
  }

  /** Puts the relations back; sessions moved or deleted since are returned as conflicts. */
  async function undo(parentId: string): Promise<UndoResult> {
    const rec = await load(parentId)
    if (!rec || rec.state !== 'applied') return { kind: 'nothing', conflicts: [] }
    const t = now()
    const plan = planUndo(rec, await store.db.items.toArray(), t)
    await store.putAll({ items: plan.items, budget_settings: [await stamp(plan.record, t)] })
    return { kind: 'undone', conflicts: plan.conflicts }
  }

  /** Closes the header prompt for good (synced); never overwrites an applied record. */
  async function dismiss(parentId: string): Promise<void> {
    const cur = await load(parentId)
    if (cur && cur.state !== 'undone' && cur.state !== 'dismissed') return
    const parent = await store.db.items.get(parentId)
    if (!parent) return
    const t = now()
    const rec: OrganiseRecord = {
      v: 1,
      state: 'dismissed',
      listId: parent.container_id,
      parentId,
      parentName: parent.name,
      at: t,
      parentArchived: parent.archived,
      children: [],
      entryCount: 0,
      entryMs: 0,
      entryDigest: '',
    }
    await store.put('budget_settings', [await stamp(rec, t)])
  }

  return { apply, undo, dismiss }
}

export const organise = makeOrganise()
