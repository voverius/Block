import { useState } from 'react'
import { syncer, useSyncStatus } from '../app'

export function Settings() {
  const s = useSyncStatus()
  const [busy, setBusy] = useState(false)
  const full = async () => {
    if (!confirm('Rebuild the local copy from the server? Pending changes are sent first.')) return
    setBusy(true)
    await syncer.fullResync()
    setBusy(false)
  }
  return (
    <div className="pad settings">
      <h2>Sync</h2>
      <dl>
        <dt>Status</dt>
        <dd>
          {s.state}
          {s.error ? ` (${s.error})` : ''}
        </dd>
        <dt>Pending changes</dt>
        <dd>{s.pending}</dd>
        <dt>Last sync</dt>
        <dd>{s.lastSync ? new Date(s.lastSync).toLocaleString('en-GB') : 'never'}</dd>
      </dl>
      <div className="form-actions">
        <button className="btn" onClick={() => void syncer.sync()} disabled={busy}>
          Sync now
        </button>
      </div>
      <div className="form-actions danger-zone">
        <button className="btn danger" onClick={() => void full()} disabled={busy}>
          Force full resync
        </button>
      </div>
    </div>
  )
}
