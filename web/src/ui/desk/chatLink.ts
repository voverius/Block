import type { MouseEvent } from 'react'
import { desk } from '../../data/desk'
import { safeHref, type Links } from '../../lib/desk'

const { userAgent, maxTouchPoints } = navigator
const HANDHELD =
  /Android|iPhone|iPad|iPod|Mobi/i.test(userAgent) ||
  (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
/** The browser inside the Claude desktop app, which silently drops links into the app itself. */
const IN_CLAUDE = /\bClaude\/\d/.test(userAgent)

/**
 * A chat's link here: the desktop app on a computer, its web page on a phone. Null where neither
 * would open. In the app's own browser the owner's computer opens it instead.
 */
export function chatLink(links: Links | undefined, id: string, topic: string) {
  const app = HANDHELD ? null : safeHref(links?.app)
  const href = app ?? safeHref(links?.web)
  if (!href) return null
  if (!app) return { href, target: '_blank', rel: 'noopener' }
  if (!IN_CLAUDE) return { href }
  const onClick = (e: MouseEvent) => {
    e.preventDefault()
    void desk.openChat(id, app, topic)
  }
  return { href, onClick }
}
