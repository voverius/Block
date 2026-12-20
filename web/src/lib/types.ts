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

/** Status definition of a space, folder or list (migration 0006); read-only here. */
export interface StatusDef extends Stamped {
  id: string
  container_id: string
  name: string
  color: string | null
  type: string | null
  position: number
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
}

export type AnyRow = Stamped & Record<string, unknown>
