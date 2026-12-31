import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { applyAccent } from '../lib/accent'
import { logOut, syncer, useAccount, useContainers, useSyncStatus } from '../app'
import { canLeave } from '../lib/account'
import { AccountSection } from './AccountSection'
import { DataGate } from './DataGate'
import { saveSettings, useSettings } from '../data/settings'
import { budget } from '../data/budget'
import { useTable } from '../lib/sharedLive'
import { CATEGORY_KEY, categoriesOf } from '../lib/budget'
import {
  DATE_FORMATS,
  dateTimeText,
  weekOrder,
  type Settings as S,
  type SettingsSection,
} from '../lib/settings'
import { homePlaces, router, settingsPages } from '../lib/route'
import { zoneNames } from '../lib/zone'
import { VERSION } from '../lib/build'
import { usePages } from './usePages'
import { RateFold, ScopeFold } from './LabourSettings'
import { Card, Fold, Row } from './SettingsParts'
import { Swatches } from './Swatches'
import { Button, ConfirmDialog, IconButton, Select, TimeInput, showToast } from './controls'
import { hoursPatch, toggleDay } from './settingsHours'
import { SpaceAvatar } from './Sidebar'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  type Clock,
  Folder,
  ListChecks,
  LogOut,
  Palette,
  RefreshCw,
  UserRound,
  Wallet,
} from './icons'

export type { SettingsSection }

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const SECTIONS: Record<
  SettingsSection,
  { title: string; about: string; Icon: typeof Clock; Page: () => ReactNode }
> = {
  account: {
    title: 'Account',
    about: 'Name, picture and signing in',
    Icon: UserRound,
    Page: AccountSection,
  },
  appearance: {
    title: 'Appearance',
    about: 'Home, navigation and accent',
    Icon: Palette,
    Page: AppearanceSection,
  },
  calendar: {
    title: 'Calendar and time',
    about: 'Week, working hours and formats',
    Icon: CalendarDays,
    Page: CalendarSection,
  },
  labour: {
    title: 'Money',
    about: 'Hourly rate and expense categories',
    Icon: Wallet,
    Page: MoneySection,
  },
  sync: { title: 'Sync', about: '', Icon: RefreshCw, Page: SyncSection },
}

/**
 * One page at a time beside the list of them. On a phone the list comes first, and a page takes
 * its place.
 */
export function Settings({ at, mobile }: { at: SettingsSection | null; mobile: boolean }) {
  const shown = at ?? (mobile ? null : 'account')
  const root = useRef<HTMLDivElement>(null)
  // Whether the list is what the Back button returns to.
  const fromList = useRef(false)
  useLayoutEffect(() => {
    root.current?.closest('.view')?.scrollTo(0, 0)
    if (!shown) fromList.current = false
  }, [shown])
  const open = (to: SettingsSection) => {
    fromList.current = !shown
    // Beside the list, looking through the pages leaves no trail to step back over.
    router.go({ dest: 'settings', settingsAt: to }, !!shown)
  }
  const back = () =>
    fromList.current ? window.history.back() : router.go({ dest: 'settings' }, true)
  const { title, Page } = SECTIONS[shown ?? 'account']
  const page = <Page />
  return (
    <div className="settings" ref={root}>
      {(!mobile || !shown) && <SectionList shown={shown} onOpen={open} />}
      {shown && (
        <section className="st-page" id={`settings-${shown}`} aria-labelledby="st-title">
          <header className="st-head">
            {mobile && (
              <IconButton label="All settings" icon={<ChevronLeft size={20} />} onClick={back} />
            )}
            <h2 id="st-title">{title}</h2>
          </header>
          {/* What the server may know better waits for it; the account and the sync do not. */}
          {shown === 'account' || shown === 'sync' ? page : <DataGate full>{page}</DataGate>}
        </section>
      )}
    </div>
  )
}

function SectionList({
  shown,
  onOpen,
}: {
  shown: SettingsSection | null
  onOpen: (at: SettingsSection) => void
}) {
  const account = useAccount()
  const sync = useSyncStatus()
  const [leaving, setLeaving] = useState(false)
  const about = (at: SettingsSection) =>
    at === 'sync' ? (STATE[sync.state] ?? sync.state) : SECTIONS[at].about
  return (
    <nav className="st-nav" aria-label="Settings">
      <div className="st-card">
        {settingsPages().map((at) => {
          const { title, Icon } = SECTIONS[at]
          return (
            <button
              key={at}
              className={`st-link${at === shown ? ' on' : ''}`}
              aria-current={at === shown ? 'page' : undefined}
              onClick={() => onOpen(at)}
            >
              <Icon size={18} aria-hidden />
              <span className="st-label">
                <span>{title}</span>
                <span className="st-sub">{about(at)}</span>
              </span>
              <ChevronRight className="st-go" size={16} aria-hidden />
            </button>
          )
        })}
      </div>
      {canLeave(account) && (
        <div className="st-card">
          <button
            className="st-link st-out"
            disabled={leaving}
            onClick={() => {
              setLeaving(true)
              void logOut().finally(() => setLeaving(false))
            }}
          >
            <LogOut size={18} aria-hidden />
            {leaving ? 'Logging out' : 'Log out'}
          </button>
        </div>
      )}
    </nav>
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

function AppearanceSection() {
  const s = useSettings()
  return (
    <>
      <Card>
        <HomeRow />
        <HomeRow phone />
        <Row label="Navigation" hint="Groups, their order and pins." named>
          <Button onClick={() => window.dispatchEvent(new Event('block:customize-nav'))}>
            Customize navigation
          </Button>
        </Row>
      </Card>
      <Card>
        <Row label="Accent" hint="The colour of current and selected things." stack>
          <Swatches
            label="Accent"
            value={s.accent}
            onPick={(accent) => {
              applyAccent(accent)
              void saveSettings({ accent })
            }}
          />
        </Row>
      </Card>
    </>
  )
}

function MoneySection() {
  return (
    <>
      <Card>
        <CategoriesRow />
      </Card>
      <RateFold />
      <ScopeFold />
    </>
  )
}

/** The expense categories; Labour comes from tracked time and is not one of them. */
function CategoriesRow() {
  const rows = useTable('budget_settings')
  const value = categoriesOf(rows.find((r) => r.id === CATEGORY_KEY)).join(', ')
  return (
    <Row label="Expense categories" hint="Separated by commas." stack named>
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
    <Row
      label="Year view list"
      hint="A list of this name opens with month and year views."
      stack
      named
    >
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
    <>
      <Card>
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
      </Card>
      <Card>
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
      </Card>
      <Fold title="More" value="Time zone, public holidays and year view">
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
      </Fold>
    </>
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
    <>
      <Card>
        <div className="st-row">
          <div className="st-label">
            <span className={`st-state ${s.state}`}>
              {STATE[s.state] ?? s.state}
              {s.error && s.state !== 'gated' ? ` (${s.error})` : ''}
            </span>
            <span className="st-sub">
              {s.pending > 0
                ? `${s.pending} ${s.pending === 1 ? 'change' : 'changes'} not sent yet`
                : `Last sync ${s.lastSync ? dateTimeText(s.lastSync, cfg) : 'never'}`}
            </span>
          </div>
          <div className="st-ctl">
            <Button
              onClick={() => void syncer.sync()}
              disabled={busy}
              pending={s.state === 'syncing'}
            >
              Sync now
            </Button>
          </div>
        </div>
      </Card>
      <Fold title="Troubleshooting" value={`Version ${VERSION}`}>
        <Row label="Pending changes">
          <span>{s.pending}</span>
        </Row>
        <Row label="Last sync">
          <span>{s.lastSync ? dateTimeText(s.lastSync, cfg) : 'Never'}</span>
        </Row>
        <Row
          label="Rebuild local copy"
          hint="Sends pending changes, then downloads everything from the server again."
        >
          <Button onClick={() => setAsking(true)} disabled={busy} pending={busy}>
            Rebuild
          </Button>
        </Row>
      </Fold>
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
    </>
  )
}
