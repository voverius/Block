import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { App } from './App'
import { READY_KEY, setOnStale, startSync, stopSync } from './app'
import { readStored } from './lib/persist'
import { SignInScreen } from './ui/SignInScreen'
import { Unreachable } from './ui/Unreachable'
import { signIn } from './data/auth'
import { firstOpen, keepAsking, loginUrl, onSession } from './data/session'
import { recheck, watchOtherTabs } from './data/session'
import { hasChoice, isOwner, type Person } from './lib/person'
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
onSession({ stop: stopSync, choose })
watchOtherTabs()

/**
 * A device that knows its person opens at once, offline too, and asks the server alongside; for
 * anyone but the owner every sync asks first, and nothing leaves until the server knows them. One
 * that does not yet asks first, so nobody's data loads before it is clear whose it should be.
 */
async function open() {
  clearTimeout(retry)
  if (opening) return
  opening = true
  const known = hasChoice()
  if (!known) {
    const next = await firstOpen(readStored(READY_KEY, false), fetch)
    if (next === 'done') return
    // No app and no sync: nothing may be written until it is known whose this device is.
    if (next === 'signin') {
      return show(<SignInScreen onSignIn={() => void loginUrl().then(signIn)} />)
    }
    if (next === 'wait') {
      opening = false
      retry = window.setTimeout(() => void open(), 8000)
      return show(<Unreachable onRetry={() => void open()} />)
    }
  }
  startSync()
  show(<App />)
  if (known && isOwner) void recheck()
  if (isOwner) keepAsking()
}
let opening = false
let retry: number | undefined
void open()
