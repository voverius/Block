const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function inline(raw: string): string {
  let s = esc(raw)
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>')
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
  s = s.replace(
    /\[([^\]]+)\]\(((?:https?:\/\/|mailto:)[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer">$1</a>',
  )
  s = s.replace(
    /\[([^\]]+)\]\(#task\/([A-Za-z0-9-]+)\)/g,
    '<a href="#task/$2" data-task="$2" class="mention">$1</a>',
  )
  return s
}

/** Small, safe markdown subset: headings, lists, task lists, quotes, code blocks, rules, emphasis, links
 * and task mentions (`[name](#task/id)`). */
export function renderMarkdown(src: string): string {
  const out: string[] = []
  let list: string[] = []
  let listTag: 'ul' | 'ol' = 'ul'
  let para: string[] = []
  let quote: string[] = []
  let code: string[] | null = null
  const flushList = () => {
    if (list.length) out.push(`<${listTag}>${list.join('')}</${listTag}>`)
    list = []
  }
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.join('<br>')}</p>`)
    para = []
  }
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${quote.join('<br>')}</blockquote>`)
    quote = []
  }
  const flush = () => {
    flushList()
    flushPara()
    flushQuote()
  }
  for (const line of src.replace(/\r\n?/g, '\n').split('\n')) {
    if (code) {
      if (/^```\s*$/.test(line)) {
        out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`)
        code = null
      } else code.push(line)
      continue
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    const li = /^\s*[-*]\s+(.*)$/.exec(line)
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line)
    const q = /^>\s?(.*)$/.exec(line)
    if (/^```/.test(line)) {
      flush()
      code = []
    } else if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      flush()
      out.push('<hr>')
    } else if (h) {
      flush()
      out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`)
    } else if (li || ol) {
      flushPara()
      flushQuote()
      const tag = li ? 'ul' : 'ol'
      if (list.length && tag !== listTag) flushList()
      listTag = tag
      const body = (li ?? ol)![1]!
      const task = li ? /^\[([ xX])\]\s+(.*)$/.exec(body) : null
      list.push(
        task
          ? `<li><input type="checkbox" disabled${task[1] === ' ' ? '' : ' checked'}> ` +
              `${inline(task[2]!)}</li>`
          : `<li>${inline(body)}</li>`,
      )
    } else if (q) {
      flushList()
      flushPara()
      quote.push(inline(q[1]!))
    } else if (line.trim() === '') {
      flush()
    } else {
      flushList()
      flushQuote()
      para.push(inline(line))
    }
  }
  if (code) out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`)
  flush()
  return out.join('')
}
