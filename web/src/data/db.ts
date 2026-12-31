import { dbName } from '../lib/person'
import Dexie, { type Table } from 'dexie'
import { splitAppRow } from './oldSettings'
import { TABLES, type TableMap, type TableName } from '../lib/types'

export interface OutboxEntry {
  /** `${table}|${rowKey}`: one entry per row, later edits coalesce. */
  k: string
  table: TableName
  key: string
}

export interface MetaRow {
  key: string
  value: unknown
}

type Tables = { [K in TableName]: Table<TableMap[K]> }

export class BlockDB extends Dexie {
  outbox!: Table<OutboxEntry, string>
  meta!: Table<MetaRow, string>
  declare containers: Tables['containers']
  declare items: Tables['items']
  declare time_entries: Tables['time_entries']
  declare tags: Tables['tags']
  declare item_tags: Tables['item_tags']
  declare time_entry_tags: Tables['time_entry_tags']
  declare checklists: Tables['checklists']
  declare checklist_items: Tables['checklist_items']
  declare field_defs: Tables['field_defs']
  declare field_values: Tables['field_values']
  declare comments: Tables['comments']
  declare attachments: Tables['attachments']
  declare recurrences: Tables['recurrences']
  declare reminders: Tables['reminders']
  declare statuses: Tables['statuses']
  declare item_links: Tables['item_links']
  declare field_locations: Tables['field_locations']
  declare views: Tables['views']
  declare report_cards: Tables['report_cards']
  declare builds: Tables['builds']
  declare expenses: Tables['expenses']
  declare budget_settings: Tables['budget_settings']
  declare settings: Tables['settings']
  declare routines: Tables['routines']
  declare routine_targets: Tables['routine_targets']
  declare routine_checkins: Tables['routine_checkins']
  declare titles: Tables['titles']
  declare title_marks: Tables['title_marks']
  declare library_state: Tables['library_state']
  declare exercises: Tables['exercises']
  declare exercise_marks: Tables['exercise_marks']
  declare workout_plans: Tables['workout_plans']
  declare workout_templates: Tables['workout_templates']
  declare template_exercises: Tables['template_exercises']
  declare workouts: Tables['workouts']
  declare workout_sets: Tables['workout_sets']
  declare foods: Tables['foods']
  declare recipes: Tables['recipes']
  declare recipe_marks: Tables['recipe_marks']
  declare recipe_ingredients: Tables['recipe_ingredients']
  declare food_phases: Tables['food_phases']
  declare food_entries: Tables['food_entries']
  declare food_days: Tables['food_days']
  declare garmin_days: Tables['garmin_days']
  declare garmin_activities: Tables['garmin_activities']
  declare weigh_ins: Tables['weigh_ins']

  constructor(name = dbName) {
    super(name)
    this.version(1).stores({
      containers: 'id, parent_id',
      items: 'id, container_id, parent_item_id, start_at',
      time_entries: 'id, item_id, start_at, end_at',
      tags: 'id, name',
      item_tags: '[item_id+tag_id], item_id',
      time_entry_tags: '[time_entry_id+tag_id]',
      checklists: 'id, item_id',
      checklist_items: 'id, checklist_id',
      field_defs: 'id, container_id',
      field_values: '[item_id+field_def_id], item_id',
      comments: 'id, item_id',
      attachments: 'id, item_id',
      outbox: 'k',
      meta: 'key',
    })
    this.version(4).stores({
      recurrences: 'id, item_id',
      reminders: 'id, item_id',
    })
    this.version(5).stores({
      statuses: 'id, container_id',
      item_links: '[item_id+other_item_id+kind], item_id, other_item_id',
      field_locations: '[field_def_id+container_id], container_id',
    })
    this.version(6).stores({
      views: 'id, location_id',
    })
    this.version(7).stores({ report_cards: 'id, position' })
    this.version(8).stores({ expenses: 'id, date, parent_id', budget_settings: 'id' })
    // Area D (Budget): builds as their own records (server migration 0013).
    this.version(13).stores({ builds: 'id, date', expenses: 'id, date, parent_id, build_id' })
    // Round 7: routines, their weekly goals and their check-ins (server migration 0017).
    this.version(17)
      .stores({
        routines: 'id, position',
        routine_targets: '[routine_id+effective_from], routine_id',
        routine_checkins: '[routine_id+date], routine_id, date',
      })
      // An older cached build advanced `rev` past routine rows it ignored: pull them again.
      .upgrade((tx) => tx.table('meta').put({ key: 'rev', value: 0 }))
    // Library: books, movies and shows (server migration 0025).
    this.version(25)
      .stores({ titles: 'id, kind', title_marks: 'title_id', library_state: 'id' })
      .upgrade((tx) => tx.table('meta').put({ key: 'rev', value: 0 }))
    this.version(26).stores({ settings: 'id' }).upgrade(splitAppRow)
    // Sports and Food (server migrations 0034 to 0039).
    this.version(27)
      .stores({
        exercises: 'id',
        exercise_marks: 'exercise_id',
        workout_plans: 'id',
        workout_templates: 'id',
        template_exercises: 'id, template_id',
        workouts: 'id, task_id',
        workout_sets: 'id, workout_id, exercise_id',
        foods: 'id',
        recipes: 'id',
        recipe_marks: 'recipe_id',
        recipe_ingredients: 'id, recipe_id',
        food_phases: 'id',
        food_entries: 'id, date',
        food_days: 'id, date',
        garmin_days: 'id',
        garmin_activities: 'id',
        weigh_ins: 'id',
      })
      // What an older version pulled left these tables out: pull everything again, and nothing
      // is taken as known until that is done.
      .upgrade(async (tx) => {
        await tx.table('meta').delete('pulledRev')
        await tx.table('meta').put({ key: 'rev', value: 0 })
      })
  }

  tbl<T extends TableName>(name: T): Table<TableMap[T]> {
    return this.table(name) as unknown as Table<TableMap[T]>
  }

  allTables(): Table[] {
    return [...TABLES.map((t) => this.table(t)), this.outbox, this.meta]
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.meta.get(key))?.value as T | undefined
  }

  setMeta(key: string, value: unknown) {
    return this.meta.put({ key, value })
  }
}

export const db = new BlockDB()
