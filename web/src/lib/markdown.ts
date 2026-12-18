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
  return s
}

/** Small, safe markdown subset: headings, lists, task lists, emphasis, code and links. */
export function renderMarkdown(src: string): string {
  const out: string[] = []
  let list: string[] = []
  let para: string[] = []
  const flushList = () => {
    if (list.length) out.push(`<ul>${list.join('')}</ul>`)
    list = []
  }
  const flushPara = () => {
    if (para.length) out.push(`<p>${para.join('<br>')}</p>`)
    para = []
  }
  for (const line of src.replace(/\r\n?/g, '\n').split('\n')) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    const li = /^\s*[-*]\s+(.*)$/.exec(line)
    if (h) {
      flushList()
      flushPara()
      out.push(`<h${h[1]!.length}>${inline(h[2]!)}</h${h[1]!.length}>`)
    } else if (li) {
      flushPara()
      const task = /^\[([ xX])\]\s+(.*)$/.exec(li[1]!)
      list.push(
        task
          ? `<li><input type="checkbox" disabled${task[1] === ' ' ? '' : ' checked'}> ` +
              `${inline(task[2]!)}</li>`
          : `<li>${inline(li[1]!)}</li>`,
      )
    } else if (line.trim() === '') {
      flushList()
      flushPara()
    } else {
      flushList()
      para.push(inline(line))
    }
  }
  flushList()
  flushPara()
  return out.join('')
}
