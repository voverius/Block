import { describe, expect, it } from 'vitest'
import { renderMarkdown } from './markdown'

describe('renderMarkdown', () => {
  it('escapes html before anything else', () => {
    expect(renderMarkdown('<script>alert(1)</script>')).toBe(
      '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>',
    )
  })
  it('renders headings, emphasis and code', () => {
    expect(renderMarkdown('## Title')).toBe('<h2>Title</h2>')
    expect(renderMarkdown('a **b** *c* `d`')).toBe(
      '<p>a <strong>b</strong> <em>c</em> <code>d</code></p>',
    )
  })
  it('renders lists and task lists', () => {
    expect(renderMarkdown('- a\n- [x] b')).toBe(
      '<ul><li>a</li><li><input type="checkbox" disabled checked> b</li></ul>',
    )
  })
  it('links only http, https and mailto', () => {
    expect(renderMarkdown('[x](https://a.b/c?d=1&e=2)')).toBe(
      '<p><a href="https://a.b/c?d=1&amp;e=2" target="_blank" rel="noreferrer">x</a></p>',
    )
    expect(renderMarkdown('[x](javascript:alert(1))')).toBe('<p>[x](javascript:alert(1))</p>')
  })
  it('splits paragraphs on blank lines and keeps single line breaks', () => {
    expect(renderMarkdown('a\nb\n\nc')).toBe('<p>a<br>b</p><p>c</p>')
  })
})
