interface NotFoundStateProps {
  /** What was not found, in the traveler's terms ("this airport"). */
  title: string
  /** Why it may not exist, and what the traveler can do instead. */
  description: string
  /** Primary way out: search for another airport. */
  onSearchAgain?: () => void
  /** Secondary way out: browse the airports Flyby already knows. */
  onBrowsePopular?: () => void
  searchLabel?: string
}

/**
 * The honest state for a resource the API says does not exist (HTTP 404).
 *
 * The API answers 404 for an unknown airport or checkpoint, so telling the
 * traveler "could not load, try again" is a false promise: the retry can
 * never succeed. This state says what is actually true and offers a way
 * forward.
 */
export default function NotFoundState({
  title,
  description,
  onSearchAgain,
  onBrowsePopular,
  searchLabel = 'Search airports',
}: NotFoundStateProps) {
  return (
    <section
      className="flex flex-col items-center justify-center text-center py-12 px-4 max-w-xl mx-auto"
      role="status"
      aria-live="polite"
    >
      <div className="mb-8" aria-hidden="true">
        <svg
          className="h-32 w-auto mx-auto text-slate-400"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <path
            d="M12 21s7-5.1 7-11a7 7 0 10-14 0c0 5.9 7 11 7 11z"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M9.5 10a2.5 2.5 0 115 0c0 1.2-.9 1.8-1.7 2.4-.6.5-.8 1-.8 1.6" strokeLinecap="round" />
          <path d="M12 17h.01" strokeLinecap="round" />
        </svg>
      </div>
      <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100 mb-2">{title}</h2>
      <p className="text-slate-600 dark:text-slate-300 mb-8 max-w-lg mx-auto leading-relaxed">
        {description}
      </p>
      {onSearchAgain && (
        <button
          type="button"
          onClick={onSearchAgain}
          className="w-full bg-gradient-to-r from-brand-600 to-brand-700 text-white px-8 py-3 rounded-xl font-semibold hover:from-brand-700 hover:to-brand-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 focus-visible:ring-offset-2 min-h-[48px]"
        >
          {searchLabel}
        </button>
      )}
      {onBrowsePopular && (
        <button
          type="button"
          onClick={onBrowsePopular}
          className="mt-4 w-full text-sm text-brand-700 dark:text-brand-100 underline hover:no-underline px-8 py-2 rounded-xl min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
        >
          Browse popular airports
        </button>
      )}
    </section>
  )
}
