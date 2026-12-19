import type { Status } from './types'
import { startOfDay } from './dates'

export type SlashId =
  | 'move'
  | 'status'
  | 'due'
  | 'start'
  | 'today'
  | 'closed'
  | 'subtask'
  | 'block'
  | 'waiting'
  | 'checklist'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullets'
  | 'numbered'
  | 'checkbox'
  | 'quote'
  | 'code'
  | 'divider'

export type SlashIcon =
  | 'move'
  | 'status'
  | 'due'
  | 'start'
  | 'today'
  | 'closed'
  | 'subtask'
  | 'block'
  | 'waiting'
  | 'checklist'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullets'
  | 'numbered'
  | 'quote'
  | 'code'
  | 'divider'

export interface SlashCommand {
  id: SlashId
  /** Typed after the slash. */
  name: string
  /** Short form, as in ClickUp (/m, /s, /d). */
  alias: string
  label: string
  icon: SlashIcon
  group: 'task' | 'format'
}

export const COMMANDS: SlashCommand[] = [
  { id: 'move', name: 'move', alias: 'm', label: 'Move to list', icon: 'move', group: 'task' },
  { id: 'status', name: 'status', alias: 's', label: 'Set status', icon: 'status', group: 'task' },
  { id: 'due', name: 'due', alias: 'd', label: 'Set due date', icon: 'due', group: 'task' },
  {
    id: 'start',
    name: 'start',
    alias: 'sd',
    label: 'Set start date',
    icon: 'start',
    group: 'task',
  },
  { id: 'today', name: 'today', alias: 'td', label: 'Due today', icon: 'today', group: 'task' },
  { id: 'closed', name: 'closed', alias: 'cl', label: 'Close task', icon: 'closed', group: 'task' },
  {
    id: 'subtask',
    name: 'subtask',
    alias: '-',
    label: 'Add subtask',
    icon: 'subtask',
    group: 'task',
  },
  { id: 'block', name: 'block', alias: 'b', label: 'Blocking', icon: 'block', group: 'task' },
  {
    id: 'waiting',
    name: 'waiting',
    alias: 'o',
    label: 'Waiting on',
    icon: 'waiting',
    group: 'task',
  },
  {
    id: 'checklist',
    name: 'check',
    alias: 'ch',
    label: 'Checklist',
    icon: 'checklist',
    group: 'task',
  },
  { id: 'h1', name: 'h1', alias: 'h1', label: 'Heading 1', icon: 'h1', group: 'format' },
  { id: 'h2', name: 'h2', alias: 'h2', label: 'Heading 2', icon: 'h2', group: 'format' },
  { id: 'h3', name: 'h3', alias: 'h3', label: 'Heading 3', icon: 'h3', group: 'format' },
  {
    id: 'bullets',
    name: 'bullets',
    alias: 'bul',
    label: 'Bulleted list',
    icon: 'bullets',
    group: 'format',
  },
  {
    id: 'numbered',
    name: 'numbered',
    alias: 'num',
    label: 'Numbered list',
    icon: 'numbered',
    group: 'format',
  },
  {
    id: 'checkbox',
    name: 'check',
    alias: 'chk',
    label: 'Checklist',
    icon: 'checklist',
    group: 'format',
  },
  { id: 'quote', name: 'quote', alias: 'q', label: 'Quote', icon: 'quote', group: 'format' },
  { id: 'code', name: 'code', alias: 'co', label: 'Code block', icon: 'code', group: 'format' },
  {
    id: 'divider',
    name: 'divider',
    alias: 'div',
    label: 'Divider',
    icon: 'divider',
    group: 'format',
  },
]

/** Commands that open a picker; the others apply at once. */
export const PICKS: Partial<Record<SlashId, 'list' | 'status' | 'date' | 'task'>> = {
  move: 'list',
  status: 'status',
  due: 'date',
  start: 'date',
  block: 'task',
  waiting: 'task',
}

export const commandsFor = (ids: SlashId[]): SlashCommand[] =>
  COMMANDS.filter((c) => ids.includes(c.id))

/** The "/query" ending at the caret, when the slash opens a word. */
export function findSlash(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)\/([a-z0-9-]*)$/i.exec(text.slice(0, caret))
  if (!m) return null
  const query = m[2] ?? ''
  return { start: caret - query.length - 1, query }
}

/** The "@@query" ending at the caret (a task mention), when it opens a word. */
export function findMention(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)@@([^\n@]{0,40})$/.exec(text.slice(0, caret))
  if (!m) return null
  const query = m[2] ?? ''
  return { start: caret - query.length - 2, query }
}

/** Prefix match on the name or the alias; exact matches first, then the menu order. */
export function filterCommands(query: string, cmds: SlashCommand[]): SlashCommand[] {
  const q = query.trim().toLowerCase()
  if (!q) return cmds
  const exact = (c: SlashCommand) => (c.name === q || c.alias === q ? 0 : 1)
  return cmds
    .filter((c) => c.name.startsWith(q) || c.alias.startsWith(q))
    .map((c, i) => ({ c, i }))
    .sort((a, b) => exact(a.c) - exact(b.c) || a.i - b.i)
    .map((x) => x.c)
}

export interface Edit {
  text: string
  caret: number
}

/** Removes text[from, to), tidying the double space it leaves. */
export function cut(text: string, from: number, to: number): Edit {
  let end = to
  if (text[from - 1] === ' ' && (text[end] === ' ' || end >= text.length)) from -= 1
  else if (from === 0 && text[end] === ' ') end += 1
  return { text: text.slice(0, from) + text.slice(end), caret: from }
}

const PREFIX: Partial<Record<SlashId, string>> = {
  h1: '# ',
  h2: '## ',
  h3: '### ',
  bullets: '- ',
  numbered: '1. ',
  checkbox: '- [ ] ',
  quote: '> ',
  divider: '---\n',
}

/** Replaces the "/command" at [start, caret) with the block it stands for. */
export function applyFormat(id: SlashId, text: string, start: number, caret: number): Edit | null {
  const code = id === 'code'
  const prefix = code ? '```\n' : PREFIX[id]
  if (prefix === undefined) return null
  const before = text.slice(0, start)
  const after = text.slice(caret)
  const lineStart = before.lastIndexOf('\n') + 1
  const lead = before.slice(lineStart).trim() === '' ? '' : '\n'
  const head = lead ? before.replace(/[ \t]+$/, '') : before.slice(0, lineStart)
  const tail = after.replace(/^ /, '')
  const body = code ? '\n```' : ''
  const sep = code ? '\n' : ''
  const out = head + lead + prefix + body + sep + tail
  return { text: out, caret: head.length + lead.length + prefix.length }
}

/** Enter in a list line: continue the list, or end it on an empty item. */
export function continueList(text: string, caret: number): Edit | null {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1
  const lineEnd = text.indexOf('\n', caret)
  if ((lineEnd === -1 ? text.length : lineEnd) !== caret) return null
  const m = /^(\s*)([-*] \[[ xX]\] |[-*] |\d+\. |> )(.*)$/.exec(text.slice(lineStart, caret))
  if (!m) return null
  const [, indent = '', marker = '', rest = ''] = m
  const after = text.slice(caret)
  if (rest.trim() === '') return { text: text.slice(0, lineStart) + after, caret: lineStart }
  const num = /^(\d+)\. $/.exec(marker)
  const next = num ? `${Number(num[1]) + 1}. ` : marker.replace(/\[[xX]\]/, '[ ]')
  const ins = `\n${indent}${next}`
  return { text: text.slice(0, caret) + ins + after, caret: caret + ins.length }
}

/** "[] " typed at the start of a line becomes a checklist line. */
export function autoFormat(text: string, caret: number): Edit | null {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1
  if (!/^\[ ?\] $/.test(text.slice(lineStart, caret))) return null
  const ins = '- [ ] '
  return { text: text.slice(0, lineStart) + ins + text.slice(caret), caret: lineStart + ins.length }
}

/** The markdown link of a task mention. */
export const mentionLink = (id: string, name: string): string =>
  `[${name.replace(/[[\]\n]/g, ' ').trim() || 'Task'}](#task/${id})`

/** Lines pasted into an add field, one entry each; null for a single line. */
export function splitPaste(text: string): string[] | null {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+|\[[ xX]\]\s+)/, '').trim())
    .filter(Boolean)
  return lines.length > 1 ? lines : null
}

/** What a picker or command decided. */
export type Applied =
  | { kind: 'move'; containerId: string }
  | { kind: 'status'; status: Status }
  | { kind: 'dates'; patch: { start_at?: number | null; due_at?: number | null } }
  | { kind: 'dependency'; relation: 'blocking' | 'waiting'; taskId: string }
  | { kind: 'subtask' }
  | { kind: 'checklist' }

/** Choices made in a creation form before the task exists. */
export interface Pending {
  containerId?: string
  status?: Status
  start_at?: number | null
  due_at?: number | null
}

/** Folds a command into the pending set; commands a new task cannot take are ignored. */
export function mergeApplied(p: Pending, a: Applied): Pending {
  if (a.kind === 'move') return { ...p, containerId: a.containerId }
  if (a.kind === 'status') return { ...p, status: a.status }
  if (a.kind === 'dates') return { ...p, ...a.patch }
  return p
}

/** The command's own result when it needs no picker (/today, /closed). */
export function instant(id: SlashId, now: number): Applied | null {
  if (id === 'today') return { kind: 'dates', patch: { due_at: startOfDay(now) } }
  if (id === 'closed') return { kind: 'status', status: 'complete' }
  if (id === 'subtask') return { kind: 'subtask' }
  if (id === 'checklist') return { kind: 'checklist' }
  return null
}
