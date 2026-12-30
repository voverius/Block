import { useState, type ReactNode } from 'react'
import { age, blocks, linkKind, reference, safeHref, type Ask, type Decision } from '../../lib/desk'
import { Check, ChevronDown, X } from '../icons'
import { chatLink } from './chatLink'

/** Text in which **words** are marked. */
export const marked = (text: string): ReactNode[] =>
  text.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))

function CardLink({ ask }: { ask: Ask }) {
  const chat = chatLink(ask.chat, ask.id, ask.topic)
  const href = safeHref(ask.content?.href)
  if (!chat && !href) return null
  const word = chat ? 'Open chat' : linkKind(href!)
  const to = chat ?? { href: href!, target: '_blank', rel: 'noopener' }
  return (
    <a className="dk-link" aria-label={`${word} ${ask.topic}`} {...to}>
      {word}
    </a>
  )
}

interface CardProps {
  ask: Ask
  now: number
  open: boolean
  linked: boolean
  failed: string | undefined
  /** A press that came back, with the owner's words. */
  returned: Decision | undefined
  onToggle: () => void
  onPress: (verdict: string, label: string, note?: string) => void
}

/**
 * One question. Opening it adds what the owner can answer with and moves nothing. One that is
 * answered in its chat has nothing to add, so it only links there.
 */
export function AskCard(props: CardProps) {
  const { ask, now, linked, failed, returned, onToggle } = props
  const id = `dk-ask-${ask.id}`
  const open = props.open && !ask.chat
  const topic = (
    <>
      <b>{ask.topic || ask.id}</b>
      {blocks(ask) && <span className="dk-blocked">Blocked</span>}
    </>
  )
  return (
    <article className={`dk-ask${open ? ' open' : ''}${linked ? ' linked' : ''}`} data-ask={ask.id}>
      <div className="dk-head">
        {ask.chat ? (
          <div className="dk-topic">{topic}</div>
        ) : (
          <button
            type="button"
            className="dk-topic"
            aria-expanded={open}
            aria-controls={id}
            onClick={onToggle}
          >
            {topic}
          </button>
        )}
        <CardLink ask={ask} />
        {!ask.chat && (
          <button
            type="button"
            className="dk-more"
            aria-label={`${open ? 'Close' : 'Answer'} ${ask.topic}`}
            aria-expanded={open}
            onClick={onToggle}
          >
            <ChevronDown size={16} aria-hidden />
          </button>
        )}
      </div>
      <div className="dk-body" onClick={open || ask.chat ? undefined : onToggle}>
        <div className="dk-question">
          <span className="dk-age">
            {ask.project && <span className="dk-tag project">{ask.project}</span>}
            {[reference(ask), age(ask.since, now)].filter(Boolean).join(' · ')}
          </span>
          <p>{ask.question}</p>
        </div>
        {ask.chat && ask.context && <p className="dk-context">{marked(ask.context)}</p>}
      </div>
      {open && (
        <div id={id}>
          <div className="dk-body">
            {ask.context && <p>{marked(ask.context)}</p>}
            <Outcomes ask={ask} />
            {failed && (
              <p className="dk-fail" role="alert">
                {failed}
              </p>
            )}
          </div>
          <Answers key={returned?.at} ask={ask} returned={returned} onPress={props.onPress} />
        </div>
      )}
    </article>
  )
}

const pickFirst = (ask: Ask) => [...ask.options].sort((x, y) => +!!y.recommended - +!!x.recommended)

/** What each option leads to. Outcomes that are all the same say nothing and are left out. */
function Outcomes({ ask }: { ask: Ask }) {
  const options = pickFirst(ask)
  const same = options.every((o) => o.outcome === options[0]!.outcome)
  const lines =
    ask.kind === 'choose' && !same
      ? options
          .filter((o) => o.outcome)
          .map((o) => `${o.label}${o.recommended ? ' (recommended)' : ''}: ${o.outcome}`)
      : []
  if (!lines.length) return null
  return (
    <div className="dk-outcomes">
      {lines.map((line, i) => (
        <div key={i}>{line}</div>
      ))}
    </div>
  )
}

function Answers({ ask, returned, onPress }: Pick<CardProps, 'ask' | 'returned' | 'onPress'>) {
  const written = ask.kind === 'discuss'
  const [back, setBack] = useState(returned?.verdict === 'send-back')
  const [text, setText] = useState(returned?.note ?? '')
  const [empty, setEmpty] = useState(false)
  const writing = written || back
  const send = () => {
    const note = text.trim()
    setEmpty(!note)
    if (!note) return
    if (written) onPress('discuss', 'Answer', note)
    else onPress('send-back', 'Sent back', note)
  }
  const hint = written ? 'Your answer to the lead' : 'Why you send it back, or what you ask'
  const button = (key: string, label: string, verdict: string, primary: boolean) => (
    <button
      key={key}
      type="button"
      className={`dk-btn${primary && !back ? ' primary' : ''}`}
      onClick={() => onPress(verdict, verdict === 'done' ? 'Did it' : (PRESSED[verdict] ?? label))}
    >
      {primary && <Check size={14} aria-hidden />}
      {label}
    </button>
  )
  return (
    <>
      {writing && (
        <div className="dk-write">
          <textarea
            aria-label={hint}
            placeholder={hint}
            maxLength={3500}
            value={text}
            autoFocus={back && !returned}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              send()
            }}
          />
          {back && (
            <button type="button" aria-label="Cancel send back" onClick={() => setBack(false)}>
              <X size={14} />
            </button>
          )}
          {empty && (
            <p className="dk-fail" role="alert">
              {written ? 'Write your answer first.' : 'Say why you send it back first.'}
            </p>
          )}
        </div>
      )}
      <div className="dk-actions">
        <div className="dk-answers" role="group" aria-label={ask.question}>
          {ask.kind === 'approve' && button('approve', 'Approve', 'approve', true)}
          {ask.kind === 'do' && button('done', 'Done', 'done', true)}
          {ask.kind === 'choose' &&
            pickFirst(ask).map((o) =>
              button(o.key ?? o.label, o.label, o.key || o.label, !!o.recommended),
            )}
          {written && (
            <button type="button" className="dk-btn primary" onClick={send}>
              Send
            </button>
          )}
        </div>
        {!written && (
          <button
            type="button"
            className={`dk-btn dk-back${back ? ' primary' : ''}`}
            onClick={back ? send : () => setBack(true)}
          >
            {back ? 'Send' : 'Send back'}
          </button>
        )}
      </div>
    </>
  )
}

const PRESSED: Record<string, string> = { approve: 'Approved' }
