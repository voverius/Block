export type Status = 'todo' | 'in_progress' | 'cancelled' | 'complete'
export type Flag = 0 | 1

interface Stamped {
  created_at: number
  updated_at: number
  deleted_at: number | null
  rev?: number
}

export interface Container extends Stamped {
  id: string
  parent_id: string | null
  name: string
  color: string | null
  position: number
  archived: Flag
  source_kind: 'space' | 'folder' | 'list' | null
  /** ClickUp's hidden folder holding a space's own lists; shown as a normal folder. */
  hidden?: Flag
  /** Area B (migration 0012): the chosen icon name, null for the default icon. */
  icon?: string | null
  /** Area B (migration 0012): listed under Favorites in the Folders sidebar. */
  favorite?: Flag
}

export interface Item extends Stamped {
  id: string
  container_id: string
  parent_item_id: string | null
  name: string
  description: string | null
  description_md: string | null
  status: Status
  source_status: string | null
  start_at: number | null
  due_at: number | null
  time_estimate_ms: number | null
  position: number
  archived: Flag
  closed_at: number | null
  done_at: number | null
  /** 1 urgent, 2 high, 3 normal, 4 low (migration 0006); absent on older servers. */
  priority?: number | null
  /** ClickUp's "has a time" of each date (imported rows); 0 is a date without a time. */
  start_has_time?: Flag | null
  due_has_time?: Flag | null
  /** The ClickUp task id of an imported task; null for one made in Block. */
  clickup_id?: string | null
}

export interface TimeEntry extends Stamped {
  id: string
  item_id: string | null
  start_at: number
  end_at: number | null
  duration_ms: number | null
  description: string | null
  billable: Flag
  source: string | null
}

export interface Tag extends Stamped {
  id: string
  name: string
  color_fg: string | null
  color_bg: string | null
}

export interface ItemTag extends Stamped {
  item_id: string
  tag_id: string
}

export interface TimeEntryTag extends Stamped {
  time_entry_id: string
  tag_id: string
}

export interface Checklist extends Stamped {
  id: string
  item_id: string
  name: string
  position: number
}

export interface ChecklistItem extends Stamped {
  id: string
  checklist_id: string
  parent_id: string | null
  name: string
  resolved: Flag
  position: number
}

export interface FieldDef extends Stamped {
  id: string
  container_id: string | null
  name: string
  type: string
  config: unknown
}

export interface FieldValue extends Stamped {
  item_id: string
  field_def_id: string
  value: unknown
}

export interface Comment extends Stamped {
  id: string
  item_id: string
  parent_comment_id: string | null
  author: string | null
  text: string
  rich: unknown
  resolved: Flag
}

export interface Attachment extends Stamped {
  id: string
  item_id: string
  title: string | null
  mime: string | null
  size: number | null
  url: string | null
}

export interface Recurrence extends Stamped {
  /** Series id; the head task carrying the rule is `item_id`. */
  id: string
  item_id: string
  rule: unknown
  anchor_at: number
  generated: number
}

export interface Reminder extends Stamped {
  id: string
  item_id: string | null
  title: string
  kind: 'at' | 'before_start' | 'before_due'
  at_ms: number | null
  offset_ms: number
  fired_at: number | null
}

/** Status definition of a space, folder or list (migrations 0006, 0016). */
export interface StatusDef extends Stamped {
  id: string
  container_id: string
  name: string
  color: string | null
  type: string | null
  position: number
  /** 1 once the owner edited it: a ClickUp re-import then leaves it alone. */
  local_edit?: number
}

/** Task dependency or link (migration 0006); read-only here. */
export interface ItemLink extends Stamped {
  item_id: string
  other_item_id: string
  kind: 'depends_on' | 'linked'
}

/** Container a custom field is available on (migration 0006); read-only here. */
export interface FieldLocation extends Stamped {
  field_def_id: string
  container_id: string
}

/** A ClickUp view of a location (migration 0008); read-only here. `settings` is JSON. */
export interface View extends Stamped {
  id: string
  clickup_id: string
  location_kind: 'team' | 'space' | 'folder' | 'list'
  location_id: string | null
  name: string
  type: 'list' | 'board' | 'calendar' | 'other'
  position: number
  settings: unknown
}

/** Dashboard card of the Reports page (migration 0009); `config` is a `CardConfig`. */
export interface ReportCard extends Stamped {
  id: string
  title: string
  position: number
  config: unknown
}

export type ExpenseStatus = 'planned' | 'paid'
export type ExpenseState = 'skipped' | 'superseded'
export type ExpenseRepeat = 'none' | 'monthly' | 'yearly'
/** `labour_recorded` is an imported labour month, `labour_adjust` a user override of one. */
export type ExpenseKind = 'expense' | 'labour_recorded' | 'labour_adjust'

/** A budget entry (migration 0010). `amount` is integer cents, `date` is YYYY-MM-DD. */
export interface Expense extends Stamped {
  id: string
  date: string
  amount: number
  currency: string
  category: string
  name: string
  status: ExpenseStatus
  /** Legacy build parent (before migration 0013); unused, builds are `build_id`. */
  parent_id: string | null
  notes: string | null
  repeat: ExpenseRepeat
  kind: ExpenseKind
  hours: number | null
  /** The build this part belongs to (migration 0013); absent on rows synced before it. */
  build_id?: string | null
  /** The due date a subscription payment paid (migration 0014); null = its own date. */
  due?: string | null
  /** The monthly subscription series this payment belongs to (migration 0015). */
  series_id?: string | null
  /** Billing month YYYY-MM of a series payment (migration 0015). */
  period?: string | null
  /** 'skipped' counts zero, 'superseded' (an annual total replaced by months) never counts. */
  state?: ExpenseState | null
  /** The day a series payment was made; null when unknown (date stays the due date). */
  paid_on?: string | null
  /** 'annual_split' (reconstructed from an annual total) or 'extra' (a one-off charge). */
  provenance?: string | null
}

/** A hardware build (migration 0013): no amount of its own, its total is its parts' sum. */
export interface Build extends Stamped {
  id: string
  name: string
  /** YYYY-MM-DD */
  date: string
  notes: string | null
}

/** Keyed JSON setting of the Budget page (migration 0010); `id` is the key. */
export interface BudgetSetting extends Stamped {
  id: string
  value: unknown
}

/** One setting a person chose (migration 0030, lib/settings.ts); `id` is its name. */
export interface SettingRow extends Stamped {
  id: string
  value: unknown
}

/** A tracked routine (migration 0017); its id is the id of its recurrence series. */
export interface Routine extends Stamped {
  id: string
  /** Stable user order. */
  position: number
  /** First tracked day, YYYY-MM-DD; the week it falls in is the incomplete first week. */
  started_on: string
  /** Explicit pauses, `from`/`to` inclusive and `to` null while paused. */
  pauses: { from: string; to: string | null }[]
  archived: Flag
}

/** One version of a routine's weekly goal, in force from `effective_from` (a Monday). */
export interface RoutineTarget extends Stamped {
  routine_id: string
  effective_from: string
  mode: 'scheduled' | 'weekly'
  per_week: number | null
  /** Required days of `scheduled` mode, bit 0 Monday ... bit 6 Sunday. */
  weekdays: number
}

/** The outcome of a routine on one day; unique per routine and date. */
export interface RoutineCheckIn extends Stamped {
  routine_id: string
  date: string
  state: 'done' | 'skipped' | 'cancelled'
  /** The occurrence task it was recorded from; null for a history-only check-in. */
  item_id: string | null
  /** `task` (the linked task finished/skipped/cancelled), `manual` (history), `import`. */
  source: 'task' | 'manual' | 'import'
}

export type TitleKind = 'book' | 'movie' | 'show'
/** `found` came from the search for new titles or from similar ones, and is not the owner's yet. */
export type TitleState =
  'owned' | 'reading' | 'want' | 'unavailable' | 'found' | 'finished' | 'dropped'

/** Facts of one kind only; unknown ones are left out. */
export interface TitleFacts {
  // Books
  /** The owner's genre shelf, 101 to 209 (`lib/library/genres.ts`). */
  shelf?: number
  audio?: boolean
  ebook?: boolean
  series?: {
    name: string
    position: number | null
    /** The books after the first one, given with the first. */
    later: { count: number; rating: number | null; lowest: number | null } | null
  }
  /** Why the search found it: "Similar to ...". */
  source?: string
  pages?: number
  hours?: number
  /** How the owner read it, and when they started (YYYY-MM-DD). */
  read_as?: 'audio' | 'book'
  started_on?: string
  /** In euros, as the owner noted it. */
  price?: number
  // Movies and shows
  on_drive?: boolean
  minutes?: number
  last_year?: number
  /** How far the owner's rating is expected to be from IMDb's. */
  taste?: number
  similar_to?: string[]
  released_on?: string
  new_episodes_on?: string
  /** Episodes on the drive by season number. */
  seasons_on_drive?: Record<string, number>
  seasons?: number
  episodes?: number
  quality?: string
}

/** A book, movie or show. Only the agent's daily run writes these rows. */
export interface Title extends Stamped {
  /** The Goodreads book id or the IMDb title id. */
  id: string
  kind: TitleKind
  state: TitleState
  name: string
  /** Authors, or directors and creators. */
  creators: string[]
  genres: string[]
  year: number | null
  about: string | null
  rating: number | null
  votes: number
  /** Out of 5 for a book, out of 10 for a movie or show. */
  my_rating: number | null
  /** YYYY-MM-DD, as is `finished_on`. */
  added_on: string | null
  finished_on: string | null
  facts: TitleFacts
}

/** What the owner decided about a title. Only the app writes these rows. */
export interface TitleMark extends Stamped {
  title_id: string
  queue_pos: number | null
  dismissed_at: number | null
  got_at: number | null
  /** A half star that refines the whole one of Goodreads. */
  my_rating: number | null
  /** What its rating does not change: "author" and "genre:<name>". */
  taste_off: string[] | null
}

/** `settings`: the owner's ranking and search. `run`: how the agent's last run went. */
export interface LibraryState extends Stamped {
  id: string
  value: unknown
}

export interface TableMap {
  containers: Container
  items: Item
  time_entries: TimeEntry
  tags: Tag
  item_tags: ItemTag
  time_entry_tags: TimeEntryTag
  checklists: Checklist
  checklist_items: ChecklistItem
  field_defs: FieldDef
  field_values: FieldValue
  comments: Comment
  attachments: Attachment
  recurrences: Recurrence
  reminders: Reminder
  statuses: StatusDef
  item_links: ItemLink
  field_locations: FieldLocation
  views: View
  report_cards: ReportCard
  builds: Build
  expenses: Expense
  budget_settings: BudgetSetting
  settings: SettingRow
  routines: Routine
  routine_targets: RoutineTarget
  routine_checkins: RoutineCheckIn
  titles: Title
  title_marks: TitleMark
  library_state: LibraryState
}
export type TableName = keyof TableMap

export const TABLES: TableName[] = [
  'containers',
  'items',
  'time_entries',
  'tags',
  'item_tags',
  'time_entry_tags',
  'checklists',
  'checklist_items',
  'field_defs',
  'field_values',
  'comments',
  'attachments',
  'recurrences',
  'reminders',
  'statuses',
  'item_links',
  'field_locations',
  'views',
  'report_cards',
  'builds',
  'expenses',
  'budget_settings',
  'settings',
  'routines',
  'routine_targets',
  'routine_checkins',
  'titles',
  'title_marks',
  'library_state',
]

// Primary key columns per table; junction tables use a composite key.
export const KEY_COLUMNS: Record<TableName, string[]> = {
  containers: ['id'],
  items: ['id'],
  time_entries: ['id'],
  tags: ['id'],
  item_tags: ['item_id', 'tag_id'],
  time_entry_tags: ['time_entry_id', 'tag_id'],
  checklists: ['id'],
  checklist_items: ['id'],
  field_defs: ['id'],
  field_values: ['item_id', 'field_def_id'],
  comments: ['id'],
  attachments: ['id'],
  recurrences: ['id'],
  reminders: ['id'],
  statuses: ['id'],
  item_links: ['item_id', 'other_item_id', 'kind'],
  field_locations: ['field_def_id', 'container_id'],
  views: ['id'],
  report_cards: ['id'],
  builds: ['id'],
  expenses: ['id'],
  budget_settings: ['id'],
  settings: ['id'],
  routines: ['id'],
  routine_targets: ['routine_id', 'effective_from'],
  routine_checkins: ['routine_id', 'date'],
  titles: ['id'],
  title_marks: ['title_id'],
  library_state: ['id'],
}

/** The rows each row hangs under, as `[column, table]`: the server's foreign keys. */
export const PARENTS: Partial<Record<TableName, [string, TableName][]>> = {
  containers: [['parent_id', 'containers']],
  items: [
    ['container_id', 'containers'],
    ['parent_item_id', 'items'],
  ],
  time_entries: [['item_id', 'items']],
  item_tags: [
    ['item_id', 'items'],
    ['tag_id', 'tags'],
  ],
  time_entry_tags: [
    ['time_entry_id', 'time_entries'],
    ['tag_id', 'tags'],
  ],
  checklists: [['item_id', 'items']],
  checklist_items: [
    ['checklist_id', 'checklists'],
    ['parent_id', 'checklist_items'],
  ],
  field_defs: [['container_id', 'containers']],
  field_values: [
    ['item_id', 'items'],
    ['field_def_id', 'field_defs'],
  ],
  comments: [
    ['item_id', 'items'],
    ['parent_comment_id', 'comments'],
  ],
  attachments: [['item_id', 'items']],
  recurrences: [['item_id', 'items']],
  reminders: [['item_id', 'items']],
  statuses: [['container_id', 'containers']],
  item_links: [
    ['item_id', 'items'],
    ['other_item_id', 'items'],
  ],
  field_locations: [
    ['field_def_id', 'field_defs'],
    ['container_id', 'containers'],
  ],
  views: [['location_id', 'containers']],
  expenses: [
    ['parent_id', 'expenses'],
    ['build_id', 'builds'],
  ],
  routine_targets: [['routine_id', 'routines']],
  routine_checkins: [['routine_id', 'routines']],
}

export type AnyRow = Stamped & Record<string, unknown>
