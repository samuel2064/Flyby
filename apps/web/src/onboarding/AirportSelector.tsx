import { useState, useRef, useEffect } from 'react'
import type { AirportSelectorProps } from './types'
import {
  POPULAR_AIRPORT_CODES,
  popularAirports,
  trackedAirports,
} from '../data/airports'

const LISTBOX_ID = 'airport-selector-results'

export default function AirportSelector({
  onSelect,
  onSkip,
  preselected,
}: AirportSelectorProps) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(preselected || null)
  // TIR-1774 / design Pattern L: the keyboard highlight is carried by
  // activeIndex and exposed to assistive tech through aria-activedescendant
  // on the input; the input keeps DOM focus for the whole interaction, so the
  // options themselves are never tab stops (tabIndex={-1}).
  const [activeIndex, setActiveIndex] = useState(-1)
  const [isOpen, setIsOpen] = useState(true)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  // The quick chips stay a short, curated list, but the searchable results
  // cover every airport the app actually tracks. The picker used to offer
  // six hardcoded airports only, so a traveler at SEA, SFO, MIA, BOS or IAH
  // had no way to pick their own airport and had to skip the step.
  const popular = popularAirports()
  const searchable = [
    ...popular,
    ...trackedAirports().filter(
      (a) =>
        !POPULAR_AIRPORT_CODES.includes(
          a.code as (typeof POPULAR_AIRPORT_CODES)[number],
        ),
    ),
  ]
  const results = query
    ? searchable.filter((a) =>
        [a.code, a.name, a.city].some((s) =>
          s.toLowerCase().includes(query.toLowerCase())
        )
      )
    : searchable

  const listVisible = isOpen && results.length > 0
  const activeOption = activeIndex >= 0 ? results[activeIndex] : undefined

  useEffect(() => {
    if (!listVisible || activeIndex < 0 || !listRef.current) return
    const item = listRef.current.children[activeIndex] as HTMLElement | undefined
    if (item && typeof item.scrollIntoView === 'function') {
      item.scrollIntoView({ block: 'nearest' })
    }
  }, [activeIndex, listVisible])

  const handleChipSelect = (code: string) => {
    setSelected(code)
  }

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(e.target.value)
    setIsOpen(true)
    setActiveIndex(-1)
  }

  const handleResultSelect = (code: string) => {
    setSelected(code)
  }

  const handleConfirm = () => {
    if (selected) {
      onSelect(selected)
    }
  }

  // TIR-1774 / design Pattern L-2 keyboard map: ArrowUp/ArrowDown move the
  // highlight (wrapping at the ends), Home/End jump, Enter chooses the
  // highlighted option, Escape closes the list and keeps focus on the input,
  // Tab closes the list and moves on.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const maxIndex = results.length - 1

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        if (maxIndex >= 0) {
          setIsOpen(true)
          setActiveIndex((prev) => (prev < maxIndex ? prev + 1 : 0))
        }
        break
      case 'ArrowUp':
        e.preventDefault()
        if (maxIndex >= 0) {
          setIsOpen(true)
          setActiveIndex((prev) => (prev > 0 ? prev - 1 : maxIndex))
        }
        break
      case 'Home':
        if (maxIndex >= 0) {
          e.preventDefault()
          setIsOpen(true)
          setActiveIndex(0)
        }
        break
      case 'End':
        if (maxIndex >= 0) {
          e.preventDefault()
          setIsOpen(true)
          setActiveIndex(maxIndex)
        }
        break
      case 'Enter':
        if (activeOption) {
          e.preventDefault()
          handleResultSelect(activeOption.code)
        }
        break
      case 'Escape':
        setIsOpen(false)
        setActiveIndex(-1)
        if (inputRef.current) inputRef.current.focus()
        break
      case 'Tab':
        setIsOpen(false)
        setActiveIndex(-1)
        break
    }
  }

  return (
    <section className="w-full max-w-xl space-y-6">
      <div className="flex items-center justify-between w-full">
        <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
          {preselected ? 'Use your nearest airport' : 'Pick your airport'}
        </h2>
        <button
          type="button"
          onClick={onSkip}
          className="text-sm text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300 min-h-[44px] min-w-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2"
          aria-label="Skip airport selection"
        >
          {/* The glyph is an icon, not a label: it is drawn the same way the
              rest of the app draws icon-only buttons, so the accessible name
              carries the action instead of the character. */}
          <svg
            aria-hidden="true"
            className="h-5 w-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <p className="text-slate-600 dark:text-slate-300 max-w-lg mx-auto">
        We'll show wait times for your checkpoints and let you report in 10 seconds.
      </p>

      <div className="flex flex-wrap gap-2 w-full justify-center">
        {popular.map((airport) => {
          const isPressed = selected === airport.code
          return (
            <button
              key={airport.code}
              type="button"
              onClick={() => handleChipSelect(airport.code)}
              aria-pressed={isPressed}
              aria-label={`${airport.code} ${airport.name}, ${airport.city}${isPressed ? ', selected' : ', not selected'}`}
              className={`min-h-[48px] min-w-[48px] px-4 py-2 rounded-xl text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 ${isPressed ? 'bg-brand-600 text-white focus-visible:ring-brand-600' : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 focus-visible:ring-slate-500'}`}
            >
              {airport.code}
            </button>
          )
        })}
      </div>

      <div className="w-full">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          autoCapitalize="characters"
          placeholder="Search by code or city"
          value={query}
          onChange={handleSearchChange}
          onKeyDown={handleKeyDown}
          onFocus={() => setIsOpen(true)}
          aria-label="Search airports by code or city"
          aria-autocomplete="list"
          aria-controls={LISTBOX_ID}
          aria-expanded={listVisible}
          // TIR-1774 (design Pattern L-1): the input owns the pointer at the
          // highlighted option; aria-selected on the options carries the
          // committed selection, this attribute carries the keyboard highlight.
          aria-activedescendant={
            listVisible && activeOption
              ? `airport-selector-option-${activeOption.code}`
              : undefined
          }
          className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl h-12 px-4 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent min-h-[48px]"
        />
      </div>

      <div className="flex-1 overflow-y-auto w-full max-h-64">
        {results.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <p className="text-slate-600 dark:text-slate-300 mb-4">
              Try a different city or code
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setSelected(null)
                setIsOpen(true)
                setActiveIndex(-1)
              }}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-2 text-sm text-brand-700 dark:text-brand-100 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
            >
              Retry
            </button>
          </div>
        ) : listVisible ? (
          <ul
            ref={listRef}
            id={LISTBOX_ID}
            className="space-y-0"
            role="listbox"
            aria-label="Airport search results"
          >
            {results.map((airport, index) => {
              const isSelected = selected === airport.code
              const isActive = index === activeIndex
              return (
                <li
                  key={airport.code}
                  id={`airport-selector-option-${airport.code}`}
                  role="option"
                  aria-selected={isSelected}
                  tabIndex={-1}
                  aria-label={`${airport.code} ${airport.name}, ${airport.city}`}
                  // TIR-1774 (design Pattern L-2): mousedown is prevented so
                  // the input never loses focus while picking an option.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleResultSelect(airport.code)}
                  className={`flex items-center justify-between px-4 py-3 cursor-pointer transition-colors min-h-[56px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${
                    isSelected
                      ? 'bg-brand-50 dark:bg-brand-900/20'
                      : isActive
                        ? 'bg-brand/10'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                  } ${isActive ? 'ring-2 ring-brand-500' : ''}`}
                >
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{airport.code}</span>
                    <span className="ml-2 text-sm text-slate-600 dark:text-slate-300">{airport.name}</span>
                    {/* TIR-1757 (design Screen D rule 5): slate-500 measured
                        4.39:1 on the brand-50 selected fill; slate-600 is
                        6.99:1 on the same fill and 7.58:1 on white. */}
                    <p className="text-xs text-slate-600 dark:text-slate-400">{airport.city}</p>
                  </div>
                  {isSelected && (
                    <svg className="w-5 h-5 text-brand-600" viewBox="0 0 20 20" fill="currentColor">
                      <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                    </svg>
                  )}
                </li>
              )
            })}
          </ul>
        ) : null}
      </div>

      <div className="pt-6">
        <button
          type="button"
          onClick={handleConfirm}
          disabled={!selected}
          aria-label={`Select ${selected || 'airport'}`}
          className="w-full bg-gradient-to-r from-brand-600 to-brand-700 text-white px-8 py-4 rounded-xl font-semibold hover:from-brand-700 hover:to-brand-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 min-h-[48px] disabled:bg-none disabled:bg-slate-300 disabled:text-slate-700 dark:disabled:bg-slate-700 dark:disabled:text-slate-300 disabled:cursor-not-allowed"
        >
          {selected ? `Select ${selected}` : 'Select Airport'}
        </button>
        <button
          type="button"
          onClick={onSkip}
          className="mt-3 w-full text-sm text-slate-500 dark:text-slate-400 underline hover:no-underline px-8 py-2 rounded-xl min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2"
          aria-label="Skip choosing an airport"
        >
          Skip
        </button>
      </div>
    </section>
  )
}