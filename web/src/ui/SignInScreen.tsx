import { Button } from './controls'

/** A device without data whose user has to sign in first. */
export function SignInScreen({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div className="dg" role="alert">
      <p className="dg-title">Sign in to load your data</p>
      <p className="dg-sub">This device holds no copy of it yet.</p>
      <Button variant="primary" onClick={onSignIn}>
        Sign in
      </Button>
    </div>
  )
}
