import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { App } from './App'
import { setOnStale, startSync } from './app'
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
startSync()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
