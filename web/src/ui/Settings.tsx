import { useState, useEffect, useMemo, type ReactNode } from 'react'
import { applyAccent } from '../lib/accent'
import { syncer, useContainers, useDataState, useSyncStatus } from '../app'
import { AccountSection } from './AccountSection'
import { DataGate } from './DataGate'
import { saveSettings, useSettings } from '../data/settings'
import { budget } from '../data/budget'
import { useTable } from '../lib/sharedLive'
import { CATEGORY_KEY, categoriesOf } from '../lib/budget'
import {
  DATE_FORMATS,
  dateTimeText,
  focusSection,
  weekOrder,
  type Settings as S,
  type SettingsSection,
} from '../lib/settings'
import { homePlaces } from '../lib/route'
import { zoneNames } from '../lib/zone'
import { VERSION } from '../lib/build'
import { mayOpen } from '../lib/pages'
import { usePages } from './usePages'
import { LabourSettings } from './LabourSettings'
import { Swatches } from './Swatches'
import { Button, ConfirmDialog, Select, TimeInput, showToast } from './controls'
import { hoursPatch, toggleDay } from './settingsHours'
import { SpaceAvatar } from './Sidebar'
import { ChevronRight, Folder, ListChecks } from './icons'

export type { SettingsSection }

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function Settings({
  focus,
  onSwitch,
}: {
  focus?: SettingsSection
  /** Asks who is using Block. */
  onSwitch: () => void
}) {
  // The sections in between come once the settings are here: go there again.
  const ready = useDataState(true) === 'ready'
  useEffect(() => {
    focusSection(document, focus)
  }, [focus, ready])
  return (
    <div className="settings">
      <AccountSection onSwitch={onSwitch} />
      <DataGate full>
        <AppearanceSection />
        <CalendarSection />
        {mayOpen('budget') && (
          <>
            <Section
              id="labour"
              title="Labour"
              hint="What your time is worth and which lists count."
            >
              <LabourSettings />
            </Section>
            <Section id="budget" title="Budget" hint="How your expenses are filed.">
              <CategoriesRow />
            </Section>
          </>
        )}
      </DataGate>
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

/** Label left, control right; on phones segmented controls and day toggles go under the label. */
function Row({
  label,
  hint,
  stack,
  named,
  children,
}: {
  label: string
  hint?: string
  stack?: boolean
  /** The control carries this label itself: the row's text is shown, not read twice. */
  named?: boolean
  children: ReactNode
}) {
  return (
    <div className={`st-row${stack ? ' stack' : ''}`}>
      <div className="st-label">
        <span aria-hidden={named || undefined}>{label}</span>
        {hint && <span className="st-sub">{hint}</span>}
      </div>
      <div className="st-ctl">{children}</div>
    </div>
  )
}

const SAME = 'same'

/**
 * Where the logo and the bare address lead: a page, or any space, folder or list. A phone goes to
 * the same place until it is given one of its own.
 */
function HomeRow({ phone = false }: { phone?: boolean }) {
  const pages = usePages()
  const settings = useSettings()
  const home = phone ? settings.homePhone : settings.home
  const containers = useContainers()
  const options = useMemo(
    () => [
      ...(phone ? [{ value: SAME, label: 'Same as desktop' }] : []),
      ...pages.flatMap(({ home: value, label, Icon }) =>
        value ? [{ value, label, icon: <Icon size={14} /> }] : [],
      ),
      ...homePlaces(containers).map(({ id, path, kind, container }) => ({
        value: `loc:${id}`,
        label: path,
        icon:
          kind === 'space' ? (
            <SpaceAvatar space={container} size={14} />
          ) : kind === 'folder' ? (
            <Folder size={14} aria-hidden />
          ) : (
            <ListChecks size={14} aria-hidden />
          ),
      })),
    ],
    [containers, pages, phone],
  )
  // A home that no longer exists, or is not for this person, opens Overview, so that is what the
  // row says. A location may still be on its way.
  const known = containers.length > 0 || !home.startsWith('loc:')
  const gone = known && !options.some((o) => o.value === home)
  const label = phone ? 'Home on the phone' : 'Home'
  return (
    <Row label={label} hint={phone ? undefined : 'Opened by the logo and when Block starts.'} named>
      <Select
        label={label}
        hideLabel
        searchable
        className="st-zone"
        value={phone && !home ? SAME : gone ? 'overview' : home}
        options={options}
        onChange={(v) =>
          void saveSettings(phone ? { homePhone: v === SAME ? '' : v } : { home: v })
        }
      />
    </Row>
  )
}

/** Appearance › Accent (design-r8 C4): six labelled swatches; a change applies at once. */
function AppearanceSection() {
  const s = useSettings()
  return (
    <Section
      id="appearance"
      title="Appearance"
      hint="Where Block starts, and the colour of current and selected things."
    >
      <HomeRow />
      <HomeRow phone />
      <Row label="Navigation" hint="The groups of the sidebar and of the phone’s bar." named>
        <Button onClick={() => window.dispatchEvent(new Event('block:customize-nav'))}>
          Customize navigation
        </Button>
      </Row>
      <Row label="Accent" stack>
        <Swatches
          label="Accent"
          value={s.accent}
          onPick={(accent) => {
            applyAccent(accent)
            void saveSettings({ accent })
          }}
        />
      </Row>
    </Section>
  )
}

/** The expense categories; Labour comes from tracked time and is not one of them. */
function CategoriesRow() {
  const rows = useTable('budget_settings')
  const value = categoriesOf(rows.find((r) => r.id === CATEGORY_KEY)).join(', ')
  return (
    <Row label="Expense categories" hint="Separated by commas." named>
      <input
        key={value}
        className="ui-input"
        aria-label="Expense categories"
        defaultValue={value}
        onBlur={(e) =>
          e.target.value.trim() !== value && void budget.saveCategories(e.target.value.split(','))
        }
      />
    </Row>
  )
}

/** The list whose year views are on without being asked for. */
function YearListRow() {
  const { yearList: name } = useSettings()
  return (
    <Row label="Year view list" hint="A list of this name opens with month and year views." named>
      <input
        key={name}
        className="ui-input"
        aria-label="Year view list"
        placeholder="None"
        defaultValue={name}
        onBlur={(e) => void saveSettings({ yearList: e.target.value.trim() })}
      />
    </Row>
  )
}

function CalendarSection() {
  const s = useSettings()
  const save = (p: Partial<S>) => void saveSettings(p)
  const zones = useMemo(
    () => zoneNames(s.timeZone).map((z) => ({ value: z, label: z.replace(/_/g, ' ') })),
    [s.timeZone],
  )
  return (
    <Section
      id="calendar"
      title="Calendar and time"
      hint="How weeks, times and dates look across the app."
    >
      <Row label="Week starts on" stack>
        <SegBtn
          label="Week starts on"
          value={s.weekStart}
          options={[
            { value: 1, text: 'Monday' },
            { value: 0, text: 'Sunday' },
          ]}
          onChange={(v) => save({ weekStart: v })}
        />
      </Row>
      <Row label="Time format" stack>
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
      <Row label="Date format" stack>
        <SegBtn
          label="Date format"
          value={s.dateFormat}
          options={DATE_FORMATS.map((f) => ({ value: f.value, text: f.label }))}
          onChange={(v) => save({ dateFormat: v })}
        />
      </Row>
      <Row label="Time zone" named>
        <Select
          label="Time zone"
          hideLabel
          searchable
          className="st-zone"
          value={s.timeZone}
          options={zones}
          onChange={(v) => save({ timeZone: v })}
        />
      </Row>
      <Row label="Working days" hint="Other days and hours are shaded in the calendar." stack>
        <div className="st-days" role="group" aria-label="Working days">
          {weekOrder(s.weekStart).map((d) => (
            <button
              key={d}
              type="button"
              className={`st-day${s.workDays.includes(d) ? ' on' : ''}`}
              aria-pressed={s.workDays.includes(d)}
              onClick={() => save({ workDays: toggleDay(s.workDays, d) })}
            >
              {DAY[d]}
            </button>
          ))}
        </div>
      </Row>
      <Row label="Working hours">
        <div className="st-hours">
          <TimeInput
            label="Working day starts"
            hideLabel
            value={Math.min(s.workStart, 1439)}
            onChange={(m) => m !== null && save(hoursPatch(s, { workStart: m }))}
          />
          <span aria-hidden>to</span>
          <TimeInput
            label="Working day ends"
            hideLabel
            value={Math.min(s.workEnd, 1439)}
            onChange={(m) => m !== null && save(hoursPatch(s, { workEnd: m }))}
          />
        </div>
      </Row>
      <Row label="Public holidays" stack>
        <SegBtn
          label="Public holidays"
          value={s.holidays}
          options={[
            { value: 'none', text: 'None' },
            { value: 'malaga', text: 'Málaga' },
          ]}
          onChange={(v) => save({ holidays: v })}
        />
      </Row>
      <YearListRow />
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
          type="button"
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
  gated: 'Sign in to sync',
  error: 'Sync failed',
  'signed-out': 'Signed out',
}

function SyncSection() {
  const s = useSyncStatus()
  const cfg = useSettings()
  const [busy, setBusy] = useState(false)
  const [asking, setAsking] = useState(false)
  const [troubleOpen, setTroubleOpen] = useState(false)
  const rebuild = async () => {
    setAsking(false)
    setBusy(true)
    try {
      await syncer.fullResync()
    } catch {
      showToast({ text: 'Could not rebuild the local copy.', tone: 'error' })
    }
    setBusy(false)
  }
  return (
    <Section
      id="sync"
      title="Sync"
      hint="This device keeps a local copy and sends changes to the server."
    >
      <Row label="Status">
        <span className={`st-state ${s.state}`}>
          {STATE[s.state] ?? s.state}
          {s.error && s.state !== 'gated' ? ` (${s.error})` : ''}
        </span>
      </Row>
      <Row label="Pending changes">
        <span>{s.pending}</span>
      </Row>
      <Row label="Last sync">
        <span>{s.lastSync ? dateTimeText(s.lastSync, cfg) : 'Never'}</span>
      </Row>
      <Row label="Version">
        <span>{VERSION}</span>
      </Row>
      <div className="st-actions">
        <Button onClick={() => void syncer.sync()} disabled={busy} pending={s.state === 'syncing'}>
          Sync now
        </Button>
      </div>
      <details className="st-trouble" onToggle={(e) => setTroubleOpen(e.currentTarget.open)}>
        <summary>
          <ChevronRight size={14} aria-hidden />
          Troubleshooting
          <span className="st-trouble-state">{troubleOpen ? 'Hide' : 'Show'}</span>
        </summary>
        <Row
          label="Rebuild local copy"
          hint="Sends pending changes, then downloads everything from the server again."
        >
          <Button onClick={() => setAsking(true)} disabled={busy} pending={busy}>
            Rebuild
          </Button>
        </Row>
      </details>
      {asking && (
        <ConfirmDialog
          title="Rebuild the local copy?"
          message="Pending changes are sent first, then everything is downloaded again."
          confirmLabel="Rebuild"
          danger
          onConfirm={() => void rebuild()}
          onCancel={() => setAsking(false)}
        />
      )}
    </Section>
  )
}
