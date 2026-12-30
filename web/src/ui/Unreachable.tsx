import { Button } from './controls'

/** A device without data whose person is not known yet: nothing to show or to write to. */
export function Unreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="dg" role="alert">
      <p className="dg-title">Could not load your data</p>
      <p className="dg-sub">
        This device is offline or the server cannot be reached. It will retry by itself.
      </p>
      <Button onClick={onRetry}>Retry</Button>
    </div>
  )
}
