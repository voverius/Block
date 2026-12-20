import { createContext, useState, type ReactNode } from 'react'
import { ChevronLeft } from '../icons'

/** A picker shown in place of its popover's content (design-system 12, nested pickers). */
export interface Nested {
  title: string
  node: ReactNode
  /** Leaves the nested picker: the popover's own content returns. */
  onBack: () => void
}

/**
 * Set by a popover or sheet for the controls inside it: a picker opened there (a DateInput's
 * calendar) replaces the content instead of floating a second panel. Null outside any popover.
 */
export const NestContext = createContext<((n: Nested | null) => void) | null>(null)

/** The nested picker of one popover or sheet. */
export const useNested = () => useState<Nested | null>(null)

/**
 * The popover body: the nested picker with a back arrow and title row while one is open, the
 * content otherwise. The content stays mounted (hidden) so the control that opened the picker
 * keeps its state.
 */
export function NestBody({
  nested,
  setNested,
  backRow = true,
  children,
}: {
  nested: Nested | null
  setNested: (n: Nested | null) => void
  /** A sheet draws the back arrow in its own title row. */
  backRow?: boolean
  children: ReactNode
}) {
  return (
    <NestContext.Provider value={setNested}>
      {nested && (
        <div className="ui-nest">
          {backRow && (
            <div className="ui-nest-head">
              <button
                type="button"
                className="btn ghost ui-icon-btn"
                aria-label="Back"
                title="Back"
                onClick={nested.onBack}
              >
                <ChevronLeft size={16} />
              </button>
              <span className="ui-nest-title">{nested.title}</span>
            </div>
          )}
          {nested.node}
        </div>
      )}
      <div className="ui-nest-root" hidden={!!nested}>
        {children}
      </div>
    </NestContext.Provider>
  )
}
