import { useEffect, useRef, useState } from 'react'
import {
  age,
  agentName,
  doing,
  dot,
  roleLabel,
  type Agent,
  type Branch,
  type Tree,
} from '../../lib/desk'
import { chatLink } from './chatLink'

interface ListProps {
  tree: Tree
  now: number
}

/** Lead › PM › Worker, one line each. A lead's or PM's row opens its chat. */
export function AgentList({ tree, now }: ListProps) {
  // The dot a finger tapped shows its word; a mouse sees it on hover.
  const [told, setTold] = useState<string | null>(null)
  useEffect(() => {
    if (!told) return
    const close = (e: Event) => {
      if (!(e.target as Element).closest('.dk-dot')) setTold(null)
    }
    document.addEventListener('pointerup', close)
    return () => document.removeEventListener('pointerup', close)
  }, [told])
  const row = (agent: Agent, level: 1 | 2 | 3) => (
    <Row key={agent.id} {...{ agent, level, now }} told={told === agent.id} onTell={setTold} />
  )
  const workers = (of: Agent, list: Agent[]) =>
    list.length > 0 && (
      <div className="dk-under dotted" role="group" aria-label={`Workers of ${of.who}`}>
        {list.map((w) => row(w, 3))}
      </div>
    )
  const pm = (b: Branch) => (
    <div key={b.agent.id}>
      {row(b.agent, 2)}
      {workers(b.agent, b.workers)}
    </div>
  )
  return (
    <>
      {tree.leads.map((b) => (
        <div key={b.agent.id} className="dk-chat">
          {row(b.agent, 1)}
          {b.pms.length + b.workers.length > 0 && (
            <div className="dk-under" role="group" aria-label={`Under ${b.agent.who}`}>
              {b.pms.map(pm)}
              {b.workers.map((w) => row(w, 3))}
            </div>
          )}
        </div>
      ))}
      {tree.pms.length + tree.workers.length > 0 && (
        <div className="dk-chat" role="group" aria-label="Not under a lead">
          {tree.pms.map(pm)}
          {tree.workers.map((w) => row(w, 3))}
        </div>
      )}
    </>
  )
}

interface RowProps {
  agent: Agent
  level: 1 | 2 | 3
  now: number
  told: boolean
  onTell: (id: string) => void
}

function Row({ agent, level, now, told, onTell }: RowProps) {
  const touch = useRef(false)
  const label = roleLabel(agent)
  const { tone, word } = dot(agent)
  const what = doing(agent)
  const link = level === 3 ? null : chatLink(agent, agent.id, agentName(agent))
  const inside = (
    <>
      {agent.main ? (
        <span />
      ) : (
        <span
          className={`dk-dot ${tone}${told ? ' told' : ''}`}
          role="img"
          aria-label={word}
          // A row that is a link takes the focus itself.
          tabIndex={link ? undefined : 0}
          onPointerDown={(e) => (touch.current = e.pointerType !== 'mouse')}
          onClick={(e) => {
            if (!touch.current) return
            e.preventDefault()
            e.stopPropagation()
            onTell(agent.id)
          }}
        />
      )}
      <span className={`dk-tag${label ? '' : ' unset'}`}>{label ?? 'no role'}</span>
      <span className="dk-line">
        <span className={agent.main ? 'dk-tag project' : level === 3 ? undefined : 'dk-who'}>
          {agentName(agent)}
        </span>
        {agent.level === 'thread' && agent.ticket && (
          <span className="dk-ticket">{agent.ticket}</span>
        )}
        {what && <span className={`dk-doing${tone === 'stuck' ? ' stuck' : ''}`}>{what}</span>}
      </span>
      <span className="dk-age">{age(agent.since, now)}</span>
    </>
  )
  const cls = `dk-row${level === 3 ? ' worker' : ''}`
  return link ? (
    <a className={cls} draggable={false} {...link}>
      {inside}
    </a>
  ) : (
    <div className={cls}>{inside}</div>
  )
}
