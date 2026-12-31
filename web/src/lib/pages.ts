/**
 * The pages of Block and who has them, in the order of the rail. The navigation, the phone's bar
 * and menu, the search palette, Settings, the choice of home and every link read this list, so a
 * new page is one line here and its component in `App.tsx`.
 */
import type { ComponentType } from 'react'
import {
  Barbell,
  CalendarDays,
  ChartColumn,
  FolderTree,
  House,
  LampDesk,
  LibraryBig,
  Settings,
  Timer,
  Wallet,
} from '../ui/icons'
import { isOwner } from './person'

interface PageInfo {
  /** How addresses write it. */
  dest: string
  /** What the app calls the view it shows. */
  view: string
  label: string
  Icon: ComponentType<{ size?: number }>
  /** Only the owner has it. It is hidden from others, and what it shows is theirs either way. */
  owner?: true
  /** How the `home` setting writes it, for a page that can be home. */
  home?: string
  /**
   * `phone`: a popover on the desktop. `foot`: at the foot of the rail, not among the others.
   * `none`: an address under another page, with no entry of its own anywhere.
   */
  place?: 'phone' | 'foot' | 'none'
  /** The key that opens it. */
  hint?: string
}

const ALL = [
  { dest: 'today', view: 'home', label: 'Overview', Icon: House, home: 'overview' },
  {
    dest: 'calendar',
    view: 'calendar',
    label: 'Calendar',
    Icon: CalendarDays,
    home: 'calendar',
    hint: 'C',
  },
  { dest: 'folders', view: 'list', label: 'Folders', Icon: FolderTree, hint: 'L' },
  { dest: 'timer', view: 'timer', label: 'Timer', Icon: Timer, place: 'phone' },
  { dest: 'sports', view: 'sports', label: 'Sports', Icon: Barbell },
  { dest: 'food', view: 'sports', label: 'Food', Icon: Barbell, place: 'none' },
  { dest: 'budget', view: 'budget', label: 'Budget', Icon: Wallet, home: 'budget', owner: true },
  {
    dest: 'reports',
    view: 'reports',
    label: 'Reports',
    Icon: ChartColumn,
    home: 'reports',
    owner: true,
  },
  {
    dest: 'library',
    view: 'library',
    label: 'Library',
    Icon: LibraryBig,
    home: 'library',
    owner: true,
  },
  { dest: 'desk', view: 'desk', label: 'Desk', Icon: LampDesk, home: 'desk', owner: true },
  { dest: 'settings', view: 'settings', label: 'Settings', Icon: Settings, place: 'foot' },
] as const satisfies readonly PageInfo[]

export type Dest = (typeof ALL)[number]['dest']
/** 'list' is the selected location with its views, 'home' the Overview. */
export type View = (typeof ALL)[number]['view']
export type Page = PageInfo & { dest: Dest; view: View }

export const PAGES: readonly Page[] = ALL

/** The pages of the owner, or those of anyone else. */
export const pagesOf = (owner: boolean) => PAGES.filter((p) => owner || !p.owner)

/** Whether whoever uses this device has a page, and with it what belongs to it elsewhere. */
export const mayOpen = (dest: Dest, owner = isOwner) => pagesOf(owner).some((p) => p.dest === dest)

export const viewOf = (dest: Dest): View => PAGES.find((p) => p.dest === dest)!.view
export const destOf = (view: View): Dest => PAGES.find((p) => p.view === view)!.dest
