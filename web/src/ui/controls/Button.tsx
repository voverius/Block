import type { ComponentPropsWithRef, ReactNode } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'

interface ButtonProps extends ComponentPropsWithRef<'button'> {
  /** One primary per area (design-system 10); danger only inside a confirm dialog. */
  variant?: ButtonVariant
  /** Saving: a spinner, and the button is disabled until it settles. */
  pending?: boolean
  icon?: ReactNode
}

/** Design-system 10 button: 28px desktop, 44px on touch; primary, secondary, ghost or danger. */
export function Button({
  variant = 'secondary',
  pending = false,
  icon,
  className,
  disabled,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  const cls = ['btn', variant, className].filter(Boolean).join(' ')
  return (
    <button
      type={type}
      className={cls}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      {...rest}
    >
      {pending ? <span className="ui-spinner" aria-hidden="true" /> : icon}
      {children}
    </button>
  )
}

interface IconButtonProps extends ComponentPropsWithRef<'button'> {
  /** Accessible name and desktop tooltip (design-system 9). */
  label: string
  icon: ReactNode
}

/** Icon-only ghost button: 28×28 with a 16px icon, 44×44 on touch. */
export function IconButton({ label, icon, className, type = 'button', ...rest }: IconButtonProps) {
  return (
    <button
      type={type}
      className={['btn', 'ghost', 'ui-icon-btn', className].filter(Boolean).join(' ')}
      aria-label={label}
      title={label}
      {...rest}
    >
      {icon}
    </button>
  )
}
