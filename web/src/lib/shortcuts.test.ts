import { describe, expect, it } from 'vitest'
import {
  createBus,
  isEditable,
  keyInfo,
  layerOpen,
  resolveShortcut,
  type KeyInfo,
} from './shortcuts'

const k = (key: string, extra: Partial<KeyInfo> = {}): KeyInfo => ({
  key,
  ctrl: false,
  meta: false,
  alt: false,
  shift: false,
  editable: false,
  ...extra,
})

describe('resolveShortcut', () => {
  it('maps plain keys to actions', () => {
    expect(resolveShortcut(k('t'))).toBe('create-task')
    expect(resolveShortcut(k('T', { shift: true }))).toBe('create-task')
    expect(resolveShortcut(k('d'))).toBe('cal-day')
    expect(resolveShortcut(k('4'))).toBe('cal-4days')
    expect(resolveShortcut(k('w'))).toBe('cal-week')
    expect(resolveShortcut(k('m'))).toBe('cal-month')
    expect(resolveShortcut(k('ArrowRight'))).toBe('cal-next')
    expect(resolveShortcut(k('j'))).toBe('cal-next')
    expect(resolveShortcut(k('ArrowLeft'))).toBe('cal-prev')
    expect(resolveShortcut(k('k'))).toBe('cal-prev')
    expect(resolveShortcut(k('.'))).toBe('cal-today')
    expect(resolveShortcut(k('+', { shift: true }))).toBe('cal-zoom-in')
    expect(resolveShortcut(k('='))).toBe('cal-zoom-in')
    expect(resolveShortcut(k('-'))).toBe('cal-zoom-out')
    expect(resolveShortcut(k('c'))).toBe('go-calendar')
    expect(resolveShortcut(k('l'))).toBe('go-list')
    expect(resolveShortcut(k('?', { shift: true }))).toBe('help')
  })
  it('leaves browser zoom and typing alone', () => {
    expect(resolveShortcut(k('=', { ctrl: true }))).toBeNull()
    expect(resolveShortcut(k('-', { meta: true }))).toBeNull()
    expect(resolveShortcut(k('-', { editable: true }))).toBeNull()
  })
  it('handles chords', () => {
    expect(resolveShortcut(k('k', { ctrl: true }))).toBe('palette')
    expect(resolveShortcut(k('k', { meta: true }))).toBe('palette')
    expect(resolveShortcut(k('z', { ctrl: true }))).toBe('undo')
    expect(resolveShortcut(k('\\', { ctrl: true }))).toBe('toggle-explorer')
  })
  it('ignores plain keys while typing but keeps chords', () => {
    expect(resolveShortcut(k('t', { editable: true }))).toBeNull()
    expect(resolveShortcut(k('k', { ctrl: true, editable: true }))).toBe('palette')
    expect(resolveShortcut(k('z', { ctrl: true, editable: true }))).toBeNull()
  })
  it('leaves other modifier combinations to the browser or other handlers', () => {
    expect(resolveShortcut(k('w', { ctrl: true }))).toBeNull()
    expect(resolveShortcut(k('d', { alt: true, shift: true }))).toBeNull()
    expect(resolveShortcut(k('x'))).toBeNull()
  })
})

describe('bus', () => {
  it('delivers actions to subscribers until they unsubscribe', () => {
    const bus = createBus()
    const got: string[] = []
    const off = bus.on((a) => got.push(a))
    bus.emit('cal-week')
    off()
    bus.emit('cal-day')
    expect(got).toEqual(['cal-week'])
  })
})

describe('typing never triggers single-key shortcuts', () => {
  const el = (tagName: string, editable = false) =>
    ({ tagName, isContentEditable: editable, closest: () => null }) as unknown as Element
  it('treats fields, selects and editable elements as typing targets', () => {
    expect(isEditable(el('INPUT'))).toBe(true)
    expect(isEditable(el('TEXTAREA'))).toBe(true)
    expect(isEditable(el('DIV', true))).toBe(true)
    expect(isEditable(el('BUTTON'))).toBe(false)
    expect(isEditable(null)).toBe(false)
  })
  it('reads a key aimed at the page as typing while a field has focus', () => {
    const doc = { activeElement: el('INPUT') }
    const was = (globalThis as { document?: unknown }).document
    ;(globalThis as { document?: unknown }).document = doc
    try {
      const info = keyInfo({ key: 'c', target: el('BODY') } as unknown as KeyboardEvent)
      expect(info.editable).toBe(true)
      expect(resolveShortcut(info)).toBeNull()
    } finally {
      ;(globalThis as { document?: unknown }).document = was
    }
  })
})

describe('single-key shortcuts behind open layers', () => {
  /** A page whose open elements match these selectors. */
  const page = (...open: string[]) => ({
    querySelector: (sel: string) =>
      sel.split(',').some((s) => open.includes(s.trim())) ? {} : null,
  })
  it('sees any shared layer, dialog, alert dialog, legacy overlay or menu', () => {
    for (const s of [
      '[data-layer]',
      '[role="dialog"]',
      '[role="alertdialog"]',
      '.overlay',
      '.cm',
    ]) {
      expect(layerOpen(page(s))).toBe(true)
    }
    expect(layerOpen(page())).toBe(false)
  })
})
