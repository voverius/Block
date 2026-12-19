import { describe, expect, it } from 'vitest'
import {
  COMMANDS,
  applyFormat,
  autoFormat,
  commandsFor,
  continueList,
  cut,
  filterCommands,
  findMention,
  findSlash,
  instant,
  mentionLink,
  mergeApplied,
  splitPaste,
} from './slash'
import { renderMarkdown } from './markdown'

const task = commandsFor(['move', 'status', 'due', 'start', 'today', 'closed', 'subtask'])
const names = (q: string) => filterCommands(q, task).map((c) => c.id)

describe('findSlash', () => {
  it('opens at the start of a word', () => {
    expect(findSlash('/', 1)).toEqual({ start: 0, query: '' })
    expect(findSlash('buy milk /mo', 12)).toEqual({ start: 9, query: 'mo' })
    expect(findSlash('x /-', 4)).toEqual({ start: 2, query: '-' })
  })
  it('ignores slashes inside words, urls and after the caret', () => {
    expect(findSlash('and/or', 6)).toBeNull()
    expect(findSlash('http://x', 8)).toBeNull()
    expect(findSlash('/move now', 9)).toBeNull()
    expect(findSlash('a\n/h1', 5)).toEqual({ start: 2, query: 'h1' })
  })
})

describe('findMention', () => {
  it('opens on @@ with the typed query', () => {
    expect(findMention('see @@rel', 9)).toEqual({ start: 4, query: 'rel' })
    expect(findMention('a@@b', 4)).toBeNull()
  })
})

describe('filterCommands', () => {
  it('lists everything for a bare slash', () => {
    expect(names('')).toHaveLength(task.length)
  })
  it('matches by name prefix or alias, exact first', () => {
    expect(names('mo')).toEqual(['move'])
    expect(names('m')).toEqual(['move'])
    expect(names('s')[0]).toBe('status')
    expect(names('s')).toContain('start')
    expect(names('sd')).toEqual(['start'])
    expect(names('d')[0]).toBe('due')
    expect(names('-')).toEqual(['subtask'])
    expect(names('zzz')).toEqual([])
  })
  it('is case insensitive', () => {
    expect(names('MOVE')).toEqual(['move'])
  })
  it('has unique ids and no clash of alias within a scope', () => {
    expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length)
  })
})

describe('cut', () => {
  it('removes the command and the space it leaves', () => {
    expect(cut('buy milk /move', 9, 14)).toEqual({ text: 'buy milk', caret: 8 })
    expect(cut('/move buy', 0, 5)).toEqual({ text: 'buy', caret: 0 })
    expect(cut('a /d b', 2, 4)).toEqual({ text: 'a b', caret: 1 })
  })
})

describe('applyFormat', () => {
  it('turns a command at the line start into the block prefix', () => {
    expect(applyFormat('h1', '/h1', 0, 3)).toEqual({ text: '# ', caret: 2 })
    expect(applyFormat('h2', 'a\n/h2', 2, 5)).toEqual({ text: 'a\n## ', caret: 5 })
    expect(applyFormat('bullets', '/bul', 0, 4)).toEqual({ text: '- ', caret: 2 })
    expect(applyFormat('numbered', '/num', 0, 4)?.text).toBe('1. ')
    expect(applyFormat('checkbox', '/chk', 0, 4)?.text).toBe('- [ ] ')
    expect(applyFormat('quote', '/q', 0, 2)?.text).toBe('> ')
  })
  it('starts a new line when the command follows text', () => {
    expect(applyFormat('h3', 'intro /h3', 6, 9)).toEqual({ text: 'intro\n### ', caret: 10 })
  })
  it('keeps the text after the caret', () => {
    expect(applyFormat('quote', '/q tail', 0, 2)).toEqual({ text: '> tail', caret: 2 })
  })
  it('makes a code block with the caret inside and a divider', () => {
    expect(applyFormat('code', '/co', 0, 3)).toEqual({ text: '```\n\n```\n', caret: 4 })
    expect(applyFormat('divider', '/div', 0, 4)).toEqual({ text: '---\n', caret: 4 })
  })
  it('returns null for a task command', () => {
    expect(applyFormat('move', '/move', 0, 5)).toBeNull()
  })
  it('renders what it writes', () => {
    const md = [
      applyFormat('h1', '/h1', 0, 3)!.text + 'Title',
      '- a',
      '1. one',
      '2. two',
      '> quoted',
      '```\ncode <b>\n```',
      '---',
    ].join('\n')
    const html = renderMarkdown(md)
    expect(html).toContain('<h1>Title</h1>')
    expect(html).toContain('<ul><li>a</li></ul>')
    expect(html).toContain('<ol><li>one</li><li>two</li></ol>')
    expect(html).toContain('<blockquote>quoted</blockquote>')
    expect(html).toContain('<pre><code>code &lt;b&gt;</code></pre>')
    expect(html).toContain('<hr>')
  })
})

describe('markdown as you type', () => {
  it('continues bullets, numbers, quotes and checklists on Enter', () => {
    expect(continueList('- a', 3)).toEqual({ text: '- a\n- ', caret: 6 })
    expect(continueList('1. a', 4)).toEqual({ text: '1. a\n2. ', caret: 8 })
    expect(continueList('> q', 3)?.text).toBe('> q\n> ')
    expect(continueList('- [x] done', 10)?.text).toBe('- [x] done\n- [ ] ')
  })
  it('ends the list on an empty item and ignores plain lines', () => {
    expect(continueList('- a\n- ', 6)).toEqual({ text: '- a\n', caret: 4 })
    expect(continueList('plain', 5)).toBeNull()
    expect(continueList('- a b', 3)).toBeNull()
  })
  it('turns "[] " into a checklist line', () => {
    expect(autoFormat('[] ', 3)).toEqual({ text: '- [ ] ', caret: 6 })
    expect(autoFormat('x\n[ ] ', 6)).toEqual({ text: 'x\n- [ ] ', caret: 8 })
    expect(autoFormat('a [] ', 5)).toBeNull()
  })
})

describe('task mention', () => {
  it('writes and renders a link to the task', () => {
    const md = mentionLink('abc-1', 'Fix [bug]')
    expect(md).toBe('[Fix  bug](#task/abc-1)')
    expect(renderMarkdown(md)).toBe(
      '<p><a href="#task/abc-1" data-task="abc-1" class="mention">Fix  bug</a></p>',
    )
  })
})

describe('splitPaste', () => {
  it('splits lines into entries and drops list markers', () => {
    expect(splitPaste('a\n- b\n\n3. c\r\n[ ] d')).toEqual(['a', 'b', 'c', 'd'])
  })
  it('leaves a single line to the normal paste', () => {
    expect(splitPaste('one line')).toBeNull()
    expect(splitPaste('one\n\n')).toBeNull()
  })
})

describe('pending choices', () => {
  it('folds list, status and dates and ignores the rest', () => {
    let p = mergeApplied({}, { kind: 'move', containerId: 'L2' })
    p = mergeApplied(p, { kind: 'status', status: 'in_progress' })
    p = mergeApplied(p, { kind: 'dates', patch: { due_at: 5 } })
    p = mergeApplied(p, { kind: 'subtask' })
    expect(p).toEqual({ containerId: 'L2', status: 'in_progress', due_at: 5 })
  })
  it('knows the commands without a picker', () => {
    const now = new Date(2026, 4, 3, 15, 30).getTime()
    expect(instant('today', now)).toEqual({
      kind: 'dates',
      patch: { due_at: new Date(2026, 4, 3).getTime() },
    })
    expect(instant('closed', now)).toEqual({ kind: 'status', status: 'complete' })
    expect(instant('move', now)).toBeNull()
  })
})
