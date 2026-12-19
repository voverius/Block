/**
 * A tiny evaluator for ClickUp formula fields built from numbers, + - * /, parentheses,
 * ROUND(x, digits) and TASK_TIME_TRACKED_HOURS. Returns null for anything else, so callers
 * fall back to the stored value.
 */
type Tok = { t: 'n'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string }

function tokenize(src: string): Tok[] | null {
  const out: Tok[] = []
  const re = /\s*(?:(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|([-+*/(),]))/y
  let pos = 0
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break
    re.lastIndex = pos
    const m = re.exec(src)
    if (!m) return null
    if (m[1] !== undefined) out.push({ t: 'n', v: Number(m[1]) })
    else if (m[2] !== undefined) out.push({ t: 'id', v: m[2].toUpperCase() })
    else out.push({ t: 'op', v: m[3]! })
    pos = re.lastIndex
  }
  return out
}

const roundTo = (x: number, digits: number) => {
  const f = 10 ** digits
  return Math.round(x * f) / f
}

/** Evaluates `formula` with the task's own tracked hours; null when it is not supported. */
export function evalFormula(formula: string, trackedHours: number): number | null {
  const toks = tokenize(formula)
  if (!toks) return null
  let i = 0
  const peek = () => toks[i]
  const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v
  const fail = Symbol('unsupported')
  const expr = (): number => {
    let a = term()
    while (isOp('+') || isOp('-')) {
      const op = toks[i++]!.v
      const b = term()
      a = op === '+' ? a + b : a - b
    }
    return a
  }
  const term = (): number => {
    let a = unary()
    while (isOp('*') || isOp('/')) {
      const op = toks[i++]!.v
      const b = unary()
      a = op === '*' ? a * b : a / b
    }
    return a
  }
  const unary = (): number => {
    if (isOp('-')) {
      i++
      return -unary()
    }
    return atom()
  }
  const atom = (): number => {
    const t = toks[i++]
    if (!t) throw fail
    if (t.t === 'n') return t.v
    if (t.t === 'op' && t.v === '(') {
      const v = expr()
      if (!isOp(')')) throw fail
      i++
      return v
    }
    if (t.t === 'id' && t.v === 'TASK_TIME_TRACKED_HOURS') return trackedHours
    if (t.t === 'id' && t.v === 'ROUND' && isOp('(')) {
      i++
      const v = expr()
      let digits = 0
      if (isOp(',')) {
        i++
        digits = expr()
      }
      if (!isOp(')')) throw fail
      i++
      return roundTo(v, digits)
    }
    throw fail
  }
  try {
    const v = expr()
    return i === toks.length && Number.isFinite(v) ? v : null
  } catch (e) {
    if (e === fail) return null
    throw e
  }
}
