import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useApi } from "../hooks/useApi";
import { useDebounce } from "../hooks/useDebounce";

export interface AirportResult {
  id: string;
  code: string;
  name: string;
  city: string;
  state: string | null;
  country: string;
  distance?: number;
}

export interface AirportSearchProps {
  onSelect?: (airport: AirportResult) => void;
  placeholder?: string;
  debounceMs?: number;
  minQueryLength?: number;
  showDistance?: boolean;
  className?: string;
  autoFocus?: boolean;
}

export function AirportSearch({
  onSelect,
  placeholder = "Search airport by code, name, or city...",
  debounceMs = 300,
  minQueryLength = 2,
  showDistance = false,
  className = "",
  autoFocus = false,
}: AirportSearchProps) {
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const debouncedQuery = useDebounce(query, debounceMs);

  // TIR-2014 (P2 Finding 15): the autocomplete always tracks the live query.
  // A submitted query used to stick, so typing after pressing Enter kept
  // querying the stale text and the suggestions no longer followed typing.
  const searchUrl =
    debouncedQuery.trim().length >= minQueryLength
      ? `/api/airports/search?q=${encodeURIComponent(debouncedQuery.trim())}`
      : null;

  const { data: results, loading, error } = useApi<AirportResult[]>(searchUrl, [searchUrl]);

  const filteredResults = useMemo(() => {
    if (!results) return [];
    if (!query.trim()) return results;
    const lowerQuery = query.toLowerCase();
    return results.filter(
      (a) =>
        a.code.toLowerCase().includes(lowerQuery) ||
        a.name.toLowerCase().includes(lowerQuery) ||
        a.city.toLowerCase().includes(lowerQuery)
    );
  }, [results, query]);

  const handleQueryChange = useCallback((value: string) => {
    setQuery(value);
    setIsOpen(value.length >= minQueryLength);
    setSelectedIndex(-1);
  }, [minQueryLength]);

  const handleClear = useCallback(() => {
    setQuery("");
    setSelectedIndex(-1);
    setIsOpen(false);
  }, []);

  // TIR-2014 (P2 Finding 15): Enter with no highlighted option must not close
  // the suggestion list — the autocomplete stays open and keeps tracking the
  // query. Selecting a highlighted option is handled in handleKeyDown.
  const handleSubmit = useCallback((e: React.FormEvent) => {
    e.preventDefault();
    if (query.length >= minQueryLength) setIsOpen(true);
  }, [query, minQueryLength]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const maxIndex = filteredResults.length - 1;

      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          if (maxIndex >= 0) {
            setSelectedIndex((prev) => (prev < maxIndex ? prev + 1 : 0));
          }
          break;
        case "ArrowUp":
          e.preventDefault();
          if (maxIndex >= 0) {
            setSelectedIndex((prev) => (prev > 0 ? prev - 1 : maxIndex));
          }
          break;
        case "Home":
          if (maxIndex >= 0) {
            e.preventDefault();
            setSelectedIndex(0);
          }
          break;
        case "End":
          if (maxIndex >= 0) {
            e.preventDefault();
            setSelectedIndex(maxIndex);
          }
          break;
        case "Enter":
          if (selectedIndex >= 0 && filteredResults[selectedIndex]) {
            e.preventDefault();
            const selected = filteredResults[selectedIndex];
            onSelect?.(selected);
            setIsOpen(false);
            setSelectedIndex(-1);
            if (inputRef.current) inputRef.current.blur();
          }
          break;
        case "Escape":
          setIsOpen(false);
          setSelectedIndex(-1);
          if (inputRef.current) inputRef.current.blur();
          break;
      }
    }, [filteredResults, selectedIndex, onSelect]);

  useEffect(() => {
    if (selectedIndex >= 0 && listRef.current) {
      const item = listRef.current.children[selectedIndex] as HTMLElement;
      if (item && typeof item.scrollIntoView === 'function') {
        item.scrollIntoView({ block: "nearest" });
      }
    }
  }, [selectedIndex]);

  useEffect(() => {
    if (autoFocus && inputRef.current) {
      inputRef.current.focus();
    }
  }, [autoFocus]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        inputRef.current &&
        !inputRef.current.contains(event.target as Node) &&
        listRef.current &&
        !listRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleResultClick = useCallback(
    (airport: AirportResult) => {
      onSelect?.(airport);
      setIsOpen(false);
      setSelectedIndex(-1);
      if (inputRef.current) inputRef.current.blur();
    },
    [onSelect]
  );

  return (
    <div className="relative">
      <form onSubmit={handleSubmit} className="relative">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          value={query}
          onChange={(e) => handleQueryChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (query.length >= minQueryLength) setIsOpen(true);
          }}
          placeholder={placeholder}
          autoComplete="off"
          autoFocus={autoFocus}
          aria-autocomplete="list"
          aria-controls="airport-search-results"
          aria-expanded={isOpen && query.length >= minQueryLength}
          // TIR-1757 (design Screen D): the keyboard highlight is exposed to
          // assistive tech only through aria-activedescendant; the input
          // keeps DOM focus for the whole interaction (WAI-ARIA combobox).
          aria-activedescendant={
            isOpen && selectedIndex >= 0 && filteredResults[selectedIndex]
              ? `airport-option-${selectedIndex}`
              : undefined
          }
          className={`w-full min-h-[44px] rounded-lg border border-gray-300 pl-4 pr-11 py-2 focus:outline-none focus:ring-2 focus:ring-brand transition ${className}`}
        />
        {query.length > 0 && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={handleClear}
            // keep DOM focus on the input so the combobox never reopens from
            // a stale onFocus while the query is being cleared
            onMouseDown={(e) => e.preventDefault()}
            className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-md text-gray-500 hover:text-gray-800 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M6 6l12 12M18 6 6 18" strokeLinecap="round" />
            </svg>
          </button>
        )}
        {isOpen && filteredResults.length > 0 && (
          <ul
            ref={listRef}
            id="airport-search-results"
            role="listbox"
            aria-label="Airport search results"
            className="absolute z-10 w-full mt-1 bg-white rounded-lg shadow-lg border border-gray-200 overflow-hidden max-h-96 overflow-y-auto"
          >
            {filteredResults.map((airport, index) => (
              // TIR-1757 (design Screen D): the option row IS the interactive
              // node - the <Link> that used to live here could not be exposed
              // as an option by AT and double-up the tab stops. Navigation
              // stays in the parent's onSelect callback. aria-selected is
              // false for every row: nothing is committed until the traveler
              // chooses, and the keyboard highlight is carried by
              // aria-activedescendant on the input.
              <li
                key={airport.id}
                id={`airport-option-${index}`}
                role="option"
                aria-selected={false}
                tabIndex={-1}
                onMouseEnter={() => setSelectedIndex(index)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleResultClick(airport)}
                className={`flex items-center justify-between w-full min-h-[44px] cursor-pointer px-4 py-2 text-left transition focus:outline-none focus:ring-2 focus:ring-brand-500 ${
                  index === selectedIndex ? "bg-brand/10" : "hover:bg-gray-50"
                } ${
                  // TIR-1757 follow-up (Pattern L-3): the input keeps DOM focus
                  // for the whole interaction, so a `focus:` ring never paints
                  // on the row and the keyboard highlight was the tint alone.
                  // brand/10 on white is about 1.05:1 - below the 3:1 floor for
                  // a non-text indicator - while brand-500 on it clears 4:1. The
                  // 2px ring belongs on the highlighted row itself (the same
                  // shape onboarding/AirportSelector.tsx already uses).
                  index === selectedIndex ? "ring-2 ring-brand-500" : ""
                }`}
              >
                <div>
                  <p className="font-semibold text-gray-900">
                    {airport.name}{" "}
                    <span className="text-slate-600 font-normal">({airport.code})</span>
                  </p>
                  <p className="text-sm text-slate-600">
                    {airport.city}{airport.state ? `, ${airport.state}` : ""} — {airport.country}
                  </p>
                  {showDistance &&
                    airport.distance !== undefined && (
                      <p className="text-xs text-slate-600">
                        {airport.distance.toFixed(1)} miles away
                      </p>
                    )}
                </div>
                <span
                  className="text-xs px-2 py-0.5 bg-brand/10 text-brand-600 rounded font-mono"
                >
                  {airport.code}
                </span>
              </li>
            ))}
          </ul>
        )}
        {(isOpen || loading) && filteredResults.length === 0 && query.length >= minQueryLength && (
          <div className="absolute z-10 w-full mt-1 bg-white rounded-lg shadow-lg border border-gray-200 p-4 text-center">
            {loading ? (
              <p className="text-gray-500">Searching...</p>
            ) : (
              <p className="text-gray-500">No airports found.</p>
            )}
          </div>
        )}
        {error && (
          <p className="text-red-600 text-sm mt-1" role="alert">
            {error}
          </p>
        )}
      </form>
    </div>
  );
}

export default AirportSearch;