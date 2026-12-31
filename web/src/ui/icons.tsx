import type { SVGProps } from 'react'
import type { Status } from '../lib/types'
import { statusPillColor } from '../lib/status'

export {
  CalendarDays,
  Camera,
  Clapperboard,
  Feather,
  ExternalLink,
  Headphones,
  LibraryBig,
  ListPlus,
  LampDesk,
  OctagonAlert,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  BookOpen,
  CalendarCheck,
  ChevronRight,
  Undo2,
  ChevronUp,
  Clock,
  Copy,
  CornerDownRight,
  Ellipsis,
  Expand,
  Filter,
  Flag,
  Folder,
  FolderTree,
  House,
  Inbox,
  Link,
  ListChecks,
  Lock,
  Maximize2,
  Download,
  Dumbbell,
  Beef,
  CakeSlice,
  Drumstick,
  EggFried,
  Fish,
  Soup,
  Wheat,
  Footprints,
  Beer,
  CookingPot,
  Flame,
  Martini,
  Utensils,
  Wine,
  TrendingUp,
  Minimize2,
  Mic,
  PanelRightOpen,
  Pause,
  Pencil,
  Snowflake,
  Wallet,
  SlidersHorizontal,
  Play,
  Plus,
  Search,
  Settings,
  SquareCheckBig,
  SquarePen,
  Star,
  Tag,
  Telescope,
  Timer,
  Trash2,
  X,
  ArrowUp,
  ArrowDown,
  ArrowUpDown,
  AlignLeft,
  Hourglass,
  CircleUser,
  CloudCheck,
  CloudAlert,
  CloudOff,
  RefreshCw,
  Hash,
  DollarSign,
  Type,
  CalendarClock,
  Sigma,
  ListTodo,
  Paperclip,
  GitMerge,
  ChevronsUpDown,
  PanelLeftClose,
  Menu,
  Square,
  CircleCheck,
  Bell,
  Repeat,
  LogIn,
  Users,
  Calendar,
  CircleDot,
  Layers,
  Columns3,
  SquareKanban,
  FolderInput,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Quote,
  Code,
  Minus,
  Ban,
  CalendarPlus,
  SquareCheck,
  ArrowLeftRight,
  GripVertical,
  LogOut,
  UserRound,
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  Bike,
  Mountain,
  Volleyball,
  Waves,
} from 'lucide-react'

type P = SVGProps<SVGSVGElement> & { size?: number }

/** Sports: a plain barbell, the two plates at each end of a slanted bar. */
export function Barbell({ size = 24, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      <path d="m6.5 6.5 11 11M21 21l-1-1M3 3l1 1M18 22l4-4M2 6l4-4M3 10l7-7M14 21l7-7" />
    </svg>
  )
}

/** Sports: a bent leg with its foot, for leg day (footprints mean walking and running). */
export function Leg({ size = 24, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      {...rest}
    >
      <path d="M5 3c0 5 3 8 8 9l-2 9h9v-2l-5-1 3-7c-2-3-5-5-6-8" />
    </svg>
  )
}

/** ClickUp's filled triangle caret; points right, rotate for open. */
export function Caret({ size = 10, open, ...rest }: P & { open?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 10 10"
      aria-hidden
      {...rest}
      style={{
        transform: open ? 'rotate(90deg)' : undefined,
        transition: 'transform .12s',
        ...rest.style,
      }}
    >
      <path d="M3 1.5 7.5 5 3 8.5z" fill="currentColor" />
    </svg>
  )
}

/** ClickUp's subtask glyph: a node with a branch to a second node. */
export function SubtaskIcon({ size = 12, ...rest }: P) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      aria-hidden
      {...rest}
    >
      <circle cx="4" cy="3.5" r="2" />
      <path d="M4 5.5v4a3 3 0 0 0 3 3h3" />
      <circle cx="12" cy="12.5" r="2" />
    </svg>
  )
}

/** Status glyph as in ClickUp lists: dashed ring open, half ring in progress, filled closed. */
export function StatusIcon({
  status,
  size = 13,
  color,
  ...rest
}: P & { status: Status; color?: string }) {
  const c = color ?? statusPillColor(status)
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" aria-hidden {...rest}>
      {status === 'todo' && (
        <circle
          cx="7"
          cy="7"
          r="5.5"
          fill="none"
          stroke={c}
          strokeWidth="1.6"
          strokeDasharray="2.2 1.6"
        />
      )}
      {status === 'in_progress' && (
        <>
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={c} strokeWidth="1.6" />
          <path d="M7 3.5a3.5 3.5 0 0 1 0 7z" fill={c} />
        </>
      )}
      {status === 'complete' && (
        <>
          <circle cx="7" cy="7" r="6.5" fill={c} />
          <path
            d="m4.3 7.2 1.8 1.8 3.6-3.8"
            fill="none"
            stroke="#111"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {status === 'cancelled' && (
        <>
          <circle cx="7" cy="7" r="6.5" fill={c} />
          <path
            d="m4.8 4.8 4.4 4.4m0-4.4-4.4 4.4"
            stroke="#111"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  )
}

/** Priority 1 urgent, 2 high, 3 normal, 4 low: ClickUp dark theme flag colours. */
export const PRIORITIES: { value: number; label: string; color: string }[] = [
  { value: 1, label: 'Urgent', color: '#ff8589' },
  { value: 2, label: 'High', color: '#ffcc4d' },
  { value: 3, label: 'Normal', color: '#6b9cff' },
  { value: 4, label: 'Low', color: '#7b7b7b' },
]
export const priorityInfo = (p: number | null | undefined) =>
  PRIORITIES.find((x) => x.value === p) ?? null

/** Filled flag in the priority colour; an outline when there is no priority. */
export function PriorityFlag({ priority, size = 14, ...rest }: P & { priority: number | null }) {
  const info = priorityInfo(priority)
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden {...rest}>
      <path
        d="M3.5 14.5V2.5m0 0h8.2l-1.8 3.2 1.8 3.3H3.5"
        fill={info ? info.color : 'none'}
        stroke={info ? info.color : 'currentColor'}
        strokeWidth="1.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  )
}

/** The ClickUp logo in one colour. */
export function ClickUpMark({ size = 12, ...rest }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...rest}>
      <path d="M2 18.439l3.69-2.828c1.961 2.56 4.044 3.739 6.363 3.739 2.307 0 4.33-1.166 6.203-3.704L22 18.405C19.298 22.065 15.941 24 12.053 24 8.178 24 4.788 22.078 2 18.439zM12.04 6.15l-6.568 5.66-3.036-3.52L12.055 0l9.543 8.296-3.05 3.509z" />
    </svg>
  )
}

/** The orange "31" calendar tile ClickUp uses for calendar views. */
export function CalendarTile({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      <rect x="1" y="2" width="14" height="13" rx="3" fill="#f76808" />
      <rect x="1" y="2" width="14" height="4" rx="2" fill="#c4510a" />
      <text
        x="8"
        y="13.2"
        textAnchor="middle"
        fontSize="7.5"
        fontWeight="700"
        fill="#fff"
        fontFamily="inherit"
      >
        31
      </text>
    </svg>
  )
}
