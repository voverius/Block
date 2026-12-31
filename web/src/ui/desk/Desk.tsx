import { useEffect, useRef, useState } from 'react'
import { useNow } from '../../app'
import { desk, type Refused } from '../../data/desk'
import { useDesk } from '../../data/useDesk'
import { useSettings } from '../../data/settings'
import { agentTree, doneAsks, glance, LEVELS, openAsks, stopped } from '../../lib/desk'
import { ChevronDown, OctagonAlert } from '../icons'
import { keepNotices } from '../../lib/deskNotices'
import { AgentList } from './AgentList'
import { AskCard } from './AskCard'
import { Calm } from './Calm'
import { DeskTitle, since } from './DeskTitle'
import { Done } from './Done'

const REFUSED: Record<Refused, string> = {
  'signed-out': 'You are signed out. Sign in to see the Desk.',
  person: 'Block does not know who is using it. Reload the page.',
}

/** What the coding agents need from the owner, and whether they work. */
export function Desk({ linked, titled }: { linked: string | null; titled: boolean }) {
  const view = useDesk()
  const now = useNow(20_000)
  const settings = useSettings()
  useEffect(() => desk.watch(), [])

  const { state, stale, at, refused, held, failed, returned, lost } = view
  const asks = openAsks(state?.asks ?? [])
  const agents = state?.agents ?? []
  const sum = glance({ asks: state?.asks ?? [], agents })
  const tree = agentTree(agents)
  const stuck = agents.filter(stopped)

  // undefined: the first question is open; null: the owner closed it.
  const [picked, setPicked] = useState<string | null | undefined>(undefined)
  const [listed, setListed] = useState(false)
  // The list opens by itself when one more lead or PM stops.
  const [stops, setStops] = useState(0)
  if (stuck.length !== stops) {
    setStops(stuck.length)
    if (stuck.length > stops) setListed(true)
  }
  // A press that came back opens its card again.
  const [seen, setSeen] = useState(returned)
  if (seen !== returned) {
    setSeen(returned)
    const back = Object.keys(returned).find((id) => returned[id] !== seen[id])
    if (back) setPicked(back)
  }
  // A link to one question opens it once it is there, and scrolls to it.
  const [followed, setFollowed] = useState<string | null>(null)
  const page = useRef<HTMLDivElement>(null)
  if (linked && linked !== followed && state) {
    setFollowed(linked)
    if (asks.some((a) => a.id === linked)) setPicked(linked)
  }
  useEffect(() => {
    if (!followed) return
    const card = page.current?.querySelector(`[data-ask="${CSS.escape(followed)}"]`)
    card?.scrollIntoView({ block: 'center' })
  }, [followed])

  const open = asks.some((a) => a.id === picked)
    ? picked
    : picked === null
      ? null
      : asks.find((a) => !a.chat)?.id
  const unread = state?.read && state.read.state !== 'ok' ? state.read : null
  const readAt = Date.parse(unread?.at ?? '')
  const strip = held ?? lost[0]
  const done = doneAsks(state?.asks ?? [], now, '', linked)

  const tiles = [
    { name: 'For you', n: sum.asks, tone: 'wait' },
    { name: LEVELS.lead.tile, n: sum.leads, tone: sum.leadStuck ? 'stuck' : 'work' },
    { name: LEVELS.thread.tile, n: sum.pms, tone: sum.pmStuck ? 'stuck' : 'work' },
    { name: LEVELS.worker.tile, n: sum.workers, tone: 'work' },
  ]

  return (
    <div className={`dk-page${stale ? ' dk-old' : ''}`} ref={page}>
      <div className={`dk-top${listed ? ' open' : ''}`}>
        {titled && <DeskTitle />}
        <button
          type="button"
          className="dk-sum"
          aria-expanded={listed}
          aria-controls="dk-agents"
          onClick={() => setListed(!listed)}
        >
          <span className="dk-tiles">
            {tiles.map(({ name, n, tone }) => (
              <span key={name} className={`dk-tile${n ? ` ${tone}` : ''}`}>
                <b>{state ? n : '–'}</b>
                <span>{name}</span>
              </span>
            ))}
          </span>
        </button>
        {listed && (
          <section id="dk-agents" className="dk-agents" aria-label="Agents">
            {agents.length ? (
              <AgentList tree={tree} now={now} />
            ) : (
              <p className="dk-none">No agent is running.</p>
            )}
          </section>
        )}
        <button
          type="button"
          className="dk-sum dk-fold"
          aria-label={listed ? 'Hide agents' : 'Show agents'}
          aria-expanded={listed}
          onClick={() => setListed(!listed)}
        >
          <ChevronDown size={20} aria-hidden />
        </button>
      </div>

      {stuck
        .filter((g) => g.kind !== 'pm')
        .map((g) => (
          <section key={g.id} className="dk-stop" aria-label="Stopped">
            <h2>
              <OctagonAlert size={16} aria-hidden /> {g.who.replace(/^Lead\s*[-·]\s*/i, '')} is
              stuck
            </h2>
            {g.doing && <p>{g.doing.replace(/[.\s]+$/, '')}.</p>}
            {view.resuming.includes(g.id) ||
            Date.parse(g.resume?.at ?? '') > (Date.parse(g.since) || 0) ? (
              <p className="dk-hint" role="status">
                Resuming…
              </p>
            ) : (
              <div className="dk-answers">
                <button
                  type="button"
                  className="dk-btn primary"
                  onClick={() => void desk.resume(g)}
                >
                  Resume
                </button>
              </div>
            )}
            {failed[g.id] && (
              <p className="dk-fail" role="alert">
                {failed[g.id]}
              </p>
            )}
            <p className="dk-hint">Resume restarts it where it stopped.</p>
          </section>
        ))}

      <section className="dk-asks" aria-labelledby="dk-for-you">
        <h2 id="dk-for-you">For you</h2>
        {asks.map((a) => (
          <AskCard
            key={a.id}
            ask={a}
            now={now}
            open={a.id === open}
            linked={a.id === linked}
            failed={failed[a.id]}
            returned={returned[a.id]}
            onToggle={() => setPicked(a.id === open ? null : a.id)}
            onPress={(verdict, label, note) => {
              setPicked(undefined)
              desk.press(a, verdict, label, note)
            }}
          />
        ))}
        {/* Nothing may read as all clear unless it is known to be. */}
        {!state && refused ? null : !state ? (
          <p className="dk-none">
            {stale ? 'Nothing has arrived from your computer yet.' : 'Loading'}
          </p>
        ) : unread ? (
          <div className="dk-calm">
            <b>
              {unread.state === 'checking' || !readAt
                ? 'Checking your chats'
                : `Chats not read since ${since(readAt, now, settings)}`}
            </b>
          </div>
        ) : (
          !asks.length &&
          (stale ? (
            <div className="dk-calm">
              <b>No news from your computer</b>
              {at && <span>Nothing needed you at {since(at, now, settings)}.</span>}
            </div>
          ) : (
            <Calm />
          ))
        )}
      </section>

      {done.total > 0 && <Done asks={state!.asks} now={now} linked={linked} />}

      <div className="dk-foot">
        {strip && (
          <div className="dk-strip" role="status">
            <span>
              <b>{strip.topic}</b> · {'label' in strip ? strip.label : strip.text}
            </span>
            {'label' in strip ? (
              <button type="button" className="dk-btn" onClick={desk.undo}>
                Undo
              </button>
            ) : (
              <button type="button" className="dk-btn" onClick={desk.seen}>
                OK
              </button>
            )}
          </div>
        )}
        {refused ? (
          <p className="dk-stale" role="alert">
            {REFUSED[refused]}
          </p>
        ) : (
          stale &&
          at && (
            <p className="dk-stale" role="alert">
              Your computer does not answer. This is from {since(at, now, settings)}.
            </p>
          )
        )}
      </div>
    </div>
  )
}

/** The mark on the Desk's place in the navigation: seen from every page. */
export function DeskMark() {
  const { state, stale } = useDesk()
  const waiting = state && !stale ? openAsks(state.asks).map((a) => a.id) : null
  const key = waiting && JSON.stringify(waiting)
  useEffect(() => {
    if (key) void keepNotices(JSON.parse(key) as string[])
  }, [key])
  if (!state) return null
  const { asks, blocked, leadStuck } = glance(state)
  if (!asks && !leadStuck) return null
  // Red once something has stopped until the owner acts, amber while the work goes on.
  const tone = stale ? 'old' : blocked || leadStuck ? 'stuck' : 'wait'
  return <span className={`dk-mark ${tone}`}>{asks || '!'}</span>
}
