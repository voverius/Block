import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { App } from './App'
import { READY_KEY, setOnStale, startSync, stopSync } from './app'
import { readStored } from './lib/persist'
import { SignInScreen } from './ui/SignInScreen'
import { Unreachable } from './ui/Unreachable'
import { firstOpen, keepAsking, onSession, watchOtherTabs } from './data/session'
import { passGate } from './lib/gate'
import { isOwner, type Person } from './lib/person'
import { Chooser } from './ui/Chooser'
import { liveUpdater, watchForUpdates } from './lib/pwaUpdate'
import { showToast } from './ui/controls'
import './styles.css'

// A new deploy is picked up by an open tab: the checks and the guarded reload are in pwaUpdate.
// The plugin's own unconditional reload is replaced by the same guarded updater, and a server
// refusal (426: this build is too old to write) takes the same path with a fresh shell fetch.
const updater = liveUpdater(
  (reload) => showToast({ text: 'Updated — reload', action: { label: 'Reload', run: reload } }),
  () =>
    showToast({
      tone: 'error',
      text: 'This Block is out of date and cannot save. Close all Block tabs and reopen.',
    }),
)
setOnStale(() => updater.stale())
registerSW({
  immediate: true,
  onNeedReload: () => updater.newBuild(),
  onRegisteredSW: (_url, reg) => watchForUpdates(reg, updater),
})
const root = createRoot(document.getElementById('root')!)
const show = (page: ReactNode) => root.render(<StrictMode>{page}</StrictMode>)
const choose = (people: Person[]) => show(<Chooser people={people} />)
/** Long enough for a text that was being typed to be kept in its owner's copy. */
const KEEP_MS = 150
let locking = false
function lock(url: string) {
  if (locking) return
  locking = true
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  // Nothing may be left for the Back button to bring back either.
  show(null)
  setTimeout(() => {
    if (url !== 'gate') location.replace(url)
    else if (!passGate(true)) show(<SignInScreen offline={false} onSignIn={() => passGate()} />)
  }, KEEP_MS)
}
window.addEventListener('pageshow', (e) => e.persisted && locking && location.reload())
onSession({ stop: stopSync, choose, lock })
watchOtherTabs()

/**
 * Asks the server first, so nobody's data shows before it is clear whose it should be. Out of
 * reach, a device that knows its person opens with its own copy; for anyone but the owner every
 * sync asks again, and nothing leaves until the server knows them.
 */
async function open() {
  clearTimeout(retry)
  if (opening) return
  opening = true
  const next = await firstOpen(readStored(READY_KEY, false), fetch)
  if (next === 'done') return
  // No app and no sync: nothing may be read or written until it is known whose this device is.
  if (next !== 'start') {
    opening = false
    retry = window.setTimeout(() => void open(), 8000)
    const again = () => void open()
    return show(
      next === 'locked' ? (
        <SignInScreen offline onSignIn={again} />
      ) : (
        <Unreachable onRetry={again} />
      ),
    )
  }
  startSync()
  show(<App />)
  if (isOwner) keepAsking()
}
let opening = false
let retry: number | undefined
void open()
