import { Button } from './controls'

/** Block closed on this device, where the page to sign in on cannot be shown by itself. */
export function SignInScreen({
  offline,
  onSignIn,
}: {
  /** The server that has that page cannot be reached. */
  offline: boolean
  onSignIn: () => void
}) {
  return (
    <div className="dg" role="alert">
      <p className="dg-title">Sign in to open Block</p>
      <p className="dg-sub">
        {offline
          ? 'This device is offline or the server cannot be reached.'
          : 'Your sign-in to this address has expired.'}
      </p>
      <Button variant="primary" onClick={onSignIn}>
        {offline ? 'Try again' : 'Sign in'}
      </Button>
    </div>
  )
}
