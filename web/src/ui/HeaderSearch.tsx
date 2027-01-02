import { useRef } from 'react'
import { setPageQuery, usePageSearchState } from '../lib/pageSearch'
import { openPalette } from './Globals'
import { Search, X } from './icons'

/**
 * The header's search: a button for the search over everything, or the field of a page that has a
 * search of its own. Ctrl K opens the one over everything on every page.
 */
export function HeaderSearch({ mobile, hint }: { mobile: boolean; hint: string | null }) {
  const { label, query } = usePageSearchState()
  const field = useRef<HTMLInputElement>(null)
  const icon = <Search size={mobile ? 18 : 14} />
  if (label === null) {
    return (
      <button className="ah-search" aria-label="Search" onClick={openPalette}>
        {icon}
        <span className="ah-label">Search</span>
        {hint && <kbd>{hint}</kbd>}
      </button>
    )
  }
  return (
    <div className="ah-search ah-field" onClick={() => field.current?.focus()}>
      {icon}
      <input
        ref={field}
        type="search"
        enterKeyHint="search"
        placeholder={label}
        aria-label={label}
        value={query}
        onChange={(e) => setPageQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key !== 'Escape') return
          e.stopPropagation()
          if (query) setPageQuery('')
          else e.currentTarget.blur()
        }}
      />
      {query && (
        <button type="button" aria-label="Clear search" onClick={() => setPageQuery('')}>
          <X size={16} />
        </button>
      )}
    </div>
  )
}
