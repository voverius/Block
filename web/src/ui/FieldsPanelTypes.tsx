import type { ComponentType } from 'react'
import { Mail, Phone } from 'lucide-react'
import { mayOpen } from '../lib/pages'
import {
  AlignLeft,
  CalendarDays,
  ChevronDown,
  DollarSign,
  Hash,
  Link,
  SquareCheckBig,
  Star,
  Tag,
  Type,
} from './icons'

export interface FpType {
  id: string
  label: string
  /** The `field_defs.type` key stored (ClickUp's: short_text is Text, text is Text area). */
  stored: string
  icon: ComponentType<{ size?: number }>
  color: string
}

/** The field types that work end to end, in the order the Create new tab lists them. */
export const FP_TYPES: FpType[] = [
  { id: 'dropdown', label: 'Dropdown', stored: 'drop_down', icon: ChevronDown, color: '#4cc3a0' },
  { id: 'text', label: 'Text', stored: 'short_text', icon: Type, color: '#8fb4f5' },
  { id: 'area', label: 'Text area (Long Text)', stored: 'text', icon: AlignLeft, color: '#8fb4f5' },
  { id: 'date', label: 'Date', stored: 'date', icon: CalendarDays, color: '#e8875a' },
  { id: 'number', label: 'Number', stored: 'number', icon: Hash, color: '#e5b567' },
  { id: 'money', label: 'Money', stored: 'currency', icon: DollarSign, color: '#3db88b' },
  { id: 'check', label: 'Checkbox', stored: 'checkbox', icon: SquareCheckBig, color: '#56d2b6' },
  { id: 'labels', label: 'Labels (Multi-select)', stored: 'labels', icon: Tag, color: '#9b87f5' },
  { id: 'rating', label: 'Rating', stored: 'emoji', icon: Star, color: '#ffc53d' },
  { id: 'url', label: 'Website', stored: 'url', icon: Link, color: '#4194f6' },
  { id: 'email', label: 'Email', stored: 'email', icon: Mail, color: '#e5484d' },
  { id: 'phone', label: 'Phone', stored: 'phone', icon: Phone, color: '#cd5c5c' },
]

/** The types to make a new field of: money belongs to the Budget, and so to who has one. */
export const NEW_TYPES = FP_TYPES.filter((t) => t.id !== 'money' || mayOpen('budget'))

/** The form type of a stored key; imported `rating` fields edit like `emoji` ones. */
export function fpTypeOf(stored: string): FpType | undefined {
  return FP_TYPES.find((t) => t.stored === (stored === 'rating' ? 'emoji' : stored))
}

/** Readable name of any stored type, supported or not (imported formulas and the like). */
export const fpTypeLabel = (stored: string): string =>
  fpTypeOf(stored)?.label ?? `${stored.replace(/_/g, ' ')} (unsupported)`
