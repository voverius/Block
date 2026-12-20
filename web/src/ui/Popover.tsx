import type { ReactNode } from 'react'
import { Popover as ControlPopover } from './controls/Popover'

interface Props {
  onClose: () => void
  children: ReactNode
  className?: string
  label: string
}

/**
 * Legacy call sites: a floating layer rendered in place under its parent element, floating on
 * phones too. New code uses `Popover` from `./controls` with an `anchor` (a sheet on phones).
 */
export function Popover({ onClose, children, className = '', label }: Props) {
  return (
    <ControlPopover label={label} onClose={onClose} className={className} phone="popover">
      {children}
    </ControlPopover>
  )
}
