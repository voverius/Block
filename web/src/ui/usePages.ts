import { useMemo } from 'react'
import { useDesk } from '../data/useDesk'
import { pagesOf, type Page } from '../lib/pages'
import { isOwner } from '../lib/person'
import { DeskIcon } from './desk/DeskTitle'

/** The pages to offer here: a Desk only where the owner's coding agents have one. */
export function usePages(): Page[] {
  const { on } = useDesk()
  return useMemo(
    () =>
      pagesOf(isOwner)
        .filter((p) => p.place !== 'none' && (on || p.dest !== 'desk'))
        .map((p) => (p.dest === 'desk' ? { ...p, Icon: DeskIcon } : p)),
    [on],
  )
}
