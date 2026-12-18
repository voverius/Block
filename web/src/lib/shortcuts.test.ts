import { describe, expect, it } from 'vitest'
import { createBus, resolveShortcut, type KeyInfo } from './shortcuts'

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
    expect(resolveShortcut(k('c'))).toBe('go-calendar')
    expect(resolveShortcut(k('l'))).toBe('go-list')
    expect(resolveShortcut(k('-'))).toBe('clear-scope')
    expect(resolveShortcut(k('?', { shift: true }))).toBe('help')
  })
  it('handles chords', () => {
    expect(resolveShortcut(k('k', { ctrl: true }))).toBe('palette')
    expect(resolveShortcut(k('k', { meta: true }))).toBe('palette')
    expect(resolveShortcut(k('z', { ctrl: true }))).toBe('undo')
    expect(resolveShortcut(k('\\', { ctrl: true }))).toBe('toggle-sidebar')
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
