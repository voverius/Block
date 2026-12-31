import { useMemo, type ReactNode } from 'react'
import { useContainers } from '../../app'
import { useSettings } from '../../data/settings'
import { navOn } from '../../lib/settings'
import { useDesk } from '../../data/useDesk'
import { fullNav, mayShow, phoneOnly, shownGroups, type NavLayout } from '../../lib/nav'
import { PAGES } from '../../lib/pages'
import { isOwner } from '../../lib/person'
import { homePlaces } from '../../lib/route'
import { containerPath } from '../../lib/tree'
import { DeskIcon, useDeskName } from '../desk/DeskTitle'
import { BookOpen, CalendarDays, Clapperboard, Repeat, Wallet } from '../icons'
import { ICONS, LocationIcon, SpaceAvatar } from '../Sidebar'

/** An item of the navigation as it is drawn. */
export interface NavEntry {
  key: string
  label: string
  icon: (size: number) => ReactNode
}
export interface NavView {
  id: string
  label: string
  icon: (size: number) => ReactNode
  entries: NavEntry[]
}

/** The icons a group can take: those of a list, and two more for the first groups. */
export const GROUP_ICONS: typeof ICONS = [
  ['calendar', 'Calendar', (p) => <CalendarDays {...p} />],
  ['wallet', 'Wallet', (p) => <Wallet {...p} />],
  ...ICONS,
]

/** Everything the navigation can show to this person, and what each item is called. */
export function useNavItems() {
  const containers = useContainers()
  const { on: desk } = useDesk()
  const deskName = useDeskName()
  return useMemo(() => {
    const places = new Map(homePlaces(containers).map((p) => [p.id, p]))
    const may = (key: string) =>
      mayShow(key, { desk, location: (id) => places.has(id), owner: isOwner })
    const entry = (key: string): NavEntry => {
      const place = key.startsWith('loc:') ? places.get(key.slice(4)) : undefined
      if (place) {
        const { container: c, kind } = place
        const space = containers.find((x) => x.id === containerPath(containers, c.id)[0])
        return {
          key,
          label: c.name,
          icon: (size) =>
            kind === 'space' ? (
              <SpaceAvatar space={c} size={size} />
            ) : (
              <LocationIcon
                c={c}
                kind={kind}
                color={c.color ?? (kind === 'list' ? space?.color : null)}
                size={size}
              />
            ),
        }
      }
      if (key === 'routines') return { key, label: 'Routines', icon: (s) => <Repeat size={s} /> }
      if (key === 'library/books')
        return { key, label: 'Books', icon: (s) => <BookOpen size={s} /> }
      if (key === 'library/tv') return { key, label: 'TV', icon: (s) => <Clapperboard size={s} /> }
      if (key === 'desk') return { key, label: deskName, icon: (s) => <DeskIcon size={s} /> }
      const { label, Icon } = PAGES.find((p) => p.dest === key) ?? PAGES[0]!
      return { key, label, icon: (s) => <Icon size={s} /> }
    }
    return { places: [...places.values()], may, entry }
  }, [containers, desk, deskName])
}

/** What a group is called and shows: its own name and icon, else those of its first item. */
export function groupLook(
  group: { name: string; icon: string },
  first: NavEntry | undefined,
): Pick<NavView, 'label' | 'icon'> {
  const own = GROUP_ICONS.find(([k]) => k === group.icon)
  const star = GROUP_ICONS.find(([k]) => k === 'star')!
  return {
    label: group.name || first?.label || 'New group',
    icon: (size) => (own ? own[2]({ size }) : (first?.icon(size) ?? star[2]({ size }))),
  }
}

/** The arrangement that applies, also while the person changes it, and the groups it shows. */
export function useNav(mobile: boolean): { layout: NavLayout; groups: NavView[] } {
  const nav = navOn(useSettings(), mobile)
  const { may, entry } = useNavItems()
  return useMemo(() => {
    const layout = fullNav(nav, isOwner)
    const groups = shownGroups(layout, (i) => may(i) && (mobile || !phoneOnly(i)))
    return {
      layout,
      groups: groups.map((g) => {
        const entries = g.items.map(entry)
        return { id: g.id, ...groupLook(g, entries[0]), entries }
      }),
    }
  }, [nav, may, entry, mobile])
}
