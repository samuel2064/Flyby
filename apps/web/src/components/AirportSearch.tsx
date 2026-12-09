import { useEffect, useRef, useState } from 'react'
import { searchAirports, type Airport } from '../data/airports'

interface AirportSearchProps {
  selected: Airport | null
  onSelect: (airport: Airport) => void
}

export function AirportSearch({ selected, onSelect }: AirportSearchProps) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const containerRef = useRef<HTMLDivElement>(null)
  const results = searchAirports(query)

  useEffect(() => {
    function onDocClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  function choose(airport: Airport) {
    onSelect(airport)
    setQuery('')
    setOpen(false)
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (!open && (event.key === 'ArrowDown' || event.key === 'Enter')) {
      setOpen(true)
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((i) => (i + 1) % results.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((i) => (i - 1 + results.length) % results.length)
    } else if (event.key === 'Home' && open && results.length > 0) {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === 'End' && open && results.length > 0) {
      event.preventDefault()
      setActiveIndex(results.length - 1)
    } else if (event.key === 'Enter' && open && results[activeIndex]) {
      event.preventDefault()
      choose(results[activeIndex])
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div ref={containerRef} className="relative w-full sm:max-w-sm">
      <label htmlFor="airport-search" className="sr-only">
        Search airports
      </label>
      <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5">
        <svg
          aria-hidden="true"
          className="h-5 w-5 text-slate-500"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" strokeLinecap="round" />
        </svg>
      </div>
      <input
        id="airport-search"
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls="airport-search-results"
        aria-autocomplete="list"
        // TIR-1757: the keyboard highlight lives on the option row and is
        // exposed to AT only through aria-activedescendant; the input keeps
        // DOM focus for the whole interaction (WAI-ARIA combobox pattern).
        aria-activedescendant={open && results.length > 0 ? `airport-option-${activeIndex}` : undefined}
        autoComplete="off"
        placeholder={selected ? `Search airports (current: ${selected.code})` : 'Search airports'}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
          setActiveIndex(0)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        // TIR-1672: slate-500 placeholder measured 4.34:1 (below the 4.5:1
        // text threshold); slate-600 is 7.58:1 on white.
        className="h-12 w-full rounded-xl border border-slate-300 bg-white pl-11 pr-4 text-base shadow-sm placeholder:text-slate-600 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500"
      />
      {open && results.length > 0 && (
        <ul
          id="airport-search-results"
          role="listbox"
          aria-label="Airports"
          className="absolute z-20 mt-2 w-full overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
        >
          {results.map((airport, index) => (
            // TIR-1757 (Screen D): the option row IS the interactive node -
            // no nested <button>/<a>/<Link>, so AT can expose it as an
            // option. aria-selected stays bound to the committed selection;
            // the keyboard highlight is expressed by aria-activedescendant
            // on the input above. tabIndex={-1} keeps the row out of the tab
            // order while letting it take the programmatic focus the focus
            // ring is measured with.
            <li
              key={airport.id}
              id={`airport-option-${index}`}
              role="option"
              aria-selected={selected !== null && airport.id === selected.id}
              tabIndex={-1}
              onMouseEnter={() => setActiveIndex(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(airport)}
              className={`flex h-12 w-full cursor-pointer items-center justify-between px-4 text-left text-base focus:outline-none focus:ring-2 focus:ring-brand-500 ${
                // TIR-1757 follow-up (Pattern L-3): the input keeps DOM focus
                // for the whole interaction, so a `focus:` ring never paints on
                // the row. The keyboard highlight was the tint alone, and
                // brand-50 on white is 1.07:1 - below the 3:1 floor for a
                // non-text indicator. brand-500 on brand-50 is 4.38:1, so the
                // 2px ring belongs on the highlighted row itself.
                index === activeIndex ? 'bg-brand-50 ring-2 ring-brand-500' : 'bg-white'
              }`}
            >
              <span className="shrink-0">
                <span className="font-semibold text-brand-700">{airport.code}</span>{' '}
                <span className="text-slate-700">{airport.city}</span>
              </span>
              {/* TIR-1757: slate-600 is 6.99:1 on the brand-50 highlight
                  (slate-500 measured 4.39:1); shown at every width, not
                  gated behind a breakpoint. */}
              <span className="ml-2 min-w-0 truncate text-xs text-slate-600">{airport.name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
