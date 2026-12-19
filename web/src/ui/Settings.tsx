import { useEffect, useState, type ReactNode } from 'react'
import { syncer, useSyncStatus } from '../app'
import { saveSettings, useSettings } from '../data/settings'
import {
  clockLabel,
  dateTimeText,
  focusSection,
  parseClockText,
  weekOrder,
  type Settings as S,
  type SettingsSection,
} from '../lib/settings'
import { LabourSettings } from './LabourSettings'

export type { SettingsSection }

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function Settings({ focus }: { focus?: SettingsSection }) {
  useEffect(() => {
    focusSection(document, focus)
  }, [focus])
  return (
    <div className="settings">
      <CalendarSection />
      <Section
        id="labour"
        title="Labour"
        hint="What your time is worth, and which lists count as labour."
      >
        <LabourSettings />
      </Section>
      <SyncSection />
    </div>
  )
}

function Section({
  id,
  title,
  hint,
  children,
}: {
  id: string
  title: string
  hint: string
  children: ReactNode
}) {
  return (
    <section className="st-sec" id={`settings-${id}`} aria-labelledby={`st-${id}`}>
      <h2 id={`st-${id}`}>{title}</h2>
      <p className="st-hint">{hint}</p>
      {children}
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="st-row" role="group" aria-label={label}>
      <div className="st-label">
        <span>{label}</span>
        {hint && <span className="st-sub">{hint}</span>}
      </div>
      <div className="st-ctl">{children}</div>
    </div>
  )
}

function Switch({
  checked,
  label,
  onChange,
}: {
  checked: boolean
  label: string
  onChange: (v: boolean) => void
}) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`st-switch${checked ? ' on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  )
}

/** A time that is committed on blur, so typing is never fought by the validation. */
function TimeField({
  label,
  minutes,
  onCommit,
}: {
  label: string
  minutes: number
  onCommit: (m: number) => void
}) {
  const { timeFormat } = useSettings()
  const [text, setText] = useState(clockLabel(minutes, timeFormat))
  useEffect(() => {
    setText(clockLabel(minutes, timeFormat))
  }, [minutes, timeFormat])
  const commit = () => {
    const m = parseClockText(text)
    if (m === null) setText(clockLabel(minutes, timeFormat))
    else if (m !== minutes) onCommit(m)
    else setText(clockLabel(minutes, timeFormat))
  }
  return (
    <input
      className="st-time"
      type="text"
      inputMode="text"
      aria-label={label}
      placeholder={timeFormat === '24h' ? '07:00' : '7:00 am'}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

function CalendarSection() {
  const s = useSettings()
  const save = (p: Partial<S>) => void saveSettings(p)
  const setHours = (p: { workStart?: number; workEnd?: number }) => {
    const start = p.workStart ?? s.workStart
    const end = p.workEnd ?? s.workEnd
    // Keep a valid window: the other end follows when the new one would invert it.
    if (end <= start) {
      if (p.workStart !== undefined) save({ workStart: start, workEnd: Math.min(1440, start + 60) })
      else save({ workEnd: end, workStart: Math.max(0, end - 60) })
    } else save(p)
  }
  const toggleDay = (d: number) =>
    save({
      workDays: s.workDays.includes(d) ? s.workDays.filter((x) => x !== d) : [...s.workDays, d],
    })
  return (
    <Section
      id="calendar"
      title="Calendar and time"
      hint="How weeks, times and dates look in the calendar, Today, lists and budget."
    >
      <Row label="Week starts on">
        <SegBtn
          label="Week starts on"
          value={s.weekStart}
          options={[
            { value: 1, text: 'Monday' },
            { value: 0, text: 'Sunday' },
          ]}
          onChange={(v) => save({ weekStart: v as 0 | 1 })}
        />
      </Row>
      <Row label="Time format">
        <SegBtn
          label="Time format"
          value={s.timeFormat}
          options={[
            { value: '24h', text: '24-hour' },
            { value: '12h', text: '12-hour' },
          ]}
          onChange={(v) => save({ timeFormat: v })}
        />
      </Row>
      <Row label="Date format">
        <SegBtn
          label="Date format"
          value={s.dateFormat}
          options={[
            { value: 'iso', text: 'yyyy-mm-dd' },
            { value: 'dmy', text: 'dd/mm/yyyy' },
            { value: 'mdy', text: 'mm/dd/yyyy' },
          ]}
          onChange={(v) => save({ dateFormat: v })}
        />
      </Row>
      <Row label="Working days" hint="Time outside working days and hours is shaded.">
        <div className="st-days" role="group" aria-label="Working days">
          {weekOrder(s.weekStart).map((d) => (
            <button
              key={d}
              className={`st-day${s.workDays.includes(d) ? ' on' : ''}`}
              aria-pressed={s.workDays.includes(d)}
              onClick={() => toggleDay(d)}
            >
              {DAY[d]}
            </button>
          ))}
        </div>
      </Row>
      <Row label="Working hours">
        <div className="st-hours">
          <TimeField
            label="Working day starts"
            minutes={s.workStart}
            onCommit={(m) => setHours({ workStart: m })}
          />
          <span aria-hidden>to</span>
          <TimeField
            label="Working day ends"
            minutes={s.workEnd}
            onCommit={(m) => setHours({ workEnd: m })}
          />
        </div>
      </Row>
      <Row label="Show weekends">
        <Switch
          label="Show weekends"
          checked={s.showWeekends}
          onChange={(v) => save({ showWeekends: v })}
        />
      </Row>
      <Row label="Show week numbers">
        <Switch
          label="Show week numbers"
          checked={s.showWeekNumbers}
          onChange={(v) => save({ showWeekNumbers: v })}
        />
      </Row>
      <Row label="Fade past tasks" hint="Tasks before today are dimmed in the calendar.">
        <Switch
          label="Fade past tasks"
          checked={s.fadePast}
          onChange={(v) => save({ fadePast: v })}
        />
      </Row>
    </Section>
  )
}

function SegBtn<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; text: string }[]
  onChange: (v: T) => void
}) {
  return (
    <div className="seg-tabs" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          role="radio"
          aria-checked={o.value === value}
          className={`tbtn${o.value === value ? ' on' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.text}
        </button>
      ))}
    </div>
  )
}

const STATE: Record<string, string> = {
  idle: 'Waiting to sync',
  syncing: 'Syncing',
  synced: 'Up to date',
  offline: 'Offline',
  error: 'Sync failed',
}

function SyncSection() {
  const s = useSyncStatus()
  const cfg = useSettings()
  const [busy, setBusy] = useState(false)
  const full = async () => {
    if (!confirm('Rebuild the local copy from the server? Pending changes are sent first.')) return
    setBusy(true)
    await syncer.fullResync()
    setBusy(false)
  }
  return (
    <section className="st-sec" id="settings-sync" aria-labelledby="st-sync">
      <h2 id="st-sync">Sync</h2>
      <p className="st-hint">This device keeps a local copy and sends changes to the server.</p>
      <Row label="Status">
        <span className={`st-state ${s.state}`}>
          {STATE[s.state] ?? s.state}
          {s.error ? ` (${s.error})` : ''}
        </span>
      </Row>
      <Row label="Pending changes">
        <span>{s.pending}</span>
      </Row>
      <Row label="Last sync">
        <span>{s.lastSync ? dateTimeText(s.lastSync, cfg) : 'never'}</span>
      </Row>
      <div className="form-actions st-actions">
        <button className="btn" onClick={() => void syncer.sync()} disabled={busy}>
          Sync now
        </button>
      </div>
      <details className="st-trouble">
        <summary>Troubleshooting</summary>
        <p className="st-hint">
          If this device shows something the server does not, rebuild the local copy. Pending
          changes are sent first, then everything is downloaded again.
        </p>
        <button className="btn danger" onClick={() => void full()} disabled={busy}>
          Rebuild local copy
        </button>
      </details>
    </section>
  )
}
