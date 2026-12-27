import { useEffect, useState, useRef, useCallback } from 'react'
import { submitWaitTimeReport } from '../api/waitTimes'
import { addReportToQueue } from '../lib/offlineQueue'
import { AIRPORTS, checkpointOptions } from '../data/airports'
import { canSubmitReport, effectiveCheckpointPick } from '../lib/reportCheckpoint'
import {
  CUSTOM_MINUTES_ERROR,
  CUSTOM_MINUTES_MAX,
  CUSTOM_MINUTES_MIN,
  parseCustomMinutes,
  resolveReportedMinutes,
} from '../lib/reportMinutes'
import { extractRateLimitSeconds, formatWaitMessage } from '../lib/rateLimitFeedback'
import { LANE_TYPES, type LaneType } from '../lib/lane'
import type { WaitLevel } from '../api/types'
import { waitLevel } from '../api/types'

interface ReportSheetProps {
  open: boolean
  airportCode: string
  checkpoint?: string
  checkpointId?: string
  onClose: () => void
  onReported: () => void
}

const WAIT_OPTIONS: number[] = [5, 10, 15, 20, 30, 45, 60, 90, 120]

const LANE_BUTTON_LABELS: Record<LaneType, string> = {
  standard: 'Standard',
  preclear: 'TSA PreCheck',
  clear: 'CLEAR',
}

const CUSTOM_MAX_MINUTES = CUSTOM_MINUTES_MAX

export function ReportSheet({
  open,
  airportCode,
  checkpoint,
  checkpointId,
  onClose,
  onReported,
}: ReportSheetProps) {
  // Picker mode (TIR-2008, P0 Finding 5): opened with no airport, the sheet
  // shows an airport selector and nothing is pre-picked - the traveler must
  // choose one explicitly; submit stays fail-closed until an airport and a
  // checkpoint are both resolvable.
  const pickerMode = airportCode.trim().length === 0
  const [pickedAirport, setPickedAirport] = useState<string>('')
  const effectiveAirportCode = pickerMode ? pickedAirport : airportCode
  const options = checkpointOptions(effectiveAirportCode)
  const [pickedCheckpoint, setPickedCheckpoint] = useState<string>('')
  // TIR-2019 / TIR-2017: no preselected wait value. The traveler must
  // explicitly pick the wait they stood - a preselected default skews every
  // report toward the default and misreports the queue.
  const [minutes, setMinutes] = useState<number | null>(null)
  const [customMinutes, setCustomMinutes] = useState<string>('')
  const [customError, setCustomError] = useState<string | null>(null)
  const [isCustom, setIsCustom] = useState(false)
  const [lane, setLane] = useState<LaneType>('standard')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const prevOpen = useRef<boolean>(open)
  // TIR-2017: one idempotency key per sheet opening, reused across retries of
  // the same submission (double-tap, network retry) so the API dedupes.
  const clientReportIdRef = useRef<string>('')

  const effectivePick = effectiveCheckpointPick(pickedCheckpoint, options)
  const activeCheckpoint = checkpoint ?? effectivePick
  // The reported wait time is whatever the traveler chose: the parsed custom
  // field, or the preset. An invalid custom value blocks the submit instead
  // of quietly reporting the preset that happened to be selected before -
  // the field said 999 while the report said 15.
  const reportedMinutes = resolveReportedMinutes({ isCustom, customMinutes, presetMinutes: minutes })
  const hasCheckpoint = canSubmitReport(activeCheckpoint) && effectiveAirportCode.trim().length > 0
  const canSubmit = hasCheckpoint && reportedMinutes !== null

  const [rateLimitUntil, setRateLimitUntil] = useState<number | null>(null)
  const [nowTick, setNowTick] = useState(() => Date.now())

  useEffect(() => {
    if (rateLimitUntil === null) return
    if (rateLimitUntil <= Date.now()) return
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [rateLimitUntil])

  const secondsLeft =
    rateLimitUntil === null ? 0 : Math.max(0, Math.ceil((rateLimitUntil - nowTick) / 1000))
  const rateLimited = rateLimitUntil !== null && secondsLeft > 0

  // The disabled label must name the actual blocker: "Pick a checkpoint first"
  // is wrong when the checkpoint is fine and the custom minutes are not, and
  // "Enter a valid wait time" is wrong when the traveler simply has not
  // picked a wait time yet.
  const submitLabel = submitting
    ? 'Submitting…'
    : rateLimited
      ? formatWaitMessage(secondsLeft)
      : !hasCheckpoint
        ? 'Pick a checkpoint first'
        : isCustom && reportedMinutes === null
          ? 'Enter a valid wait time'
          : !isCustom && minutes === null
            ? 'Pick a wait time'
            : 'Submit report'

  useEffect(() => {
    if (!open) return
    // The element that had focus when the sheet opened - kept in a REF, never
    // in state: a state value here would put the effect's own dependency in
    // its dependency array, and every re-run would capture the focused
    // element back into state, re-triggering the effect. That loop never
    // settled: the sheet burned CPU, focus ping-ponged between the trigger
    // and the dialog, the post-submit auto-close timer never got to run (the
    // sheet stayed open over its own confirmation), and a test that rendered
    // the sheet never finished.
    returnFocusRef.current = document.activeElement as HTMLElement | null
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
        return
      }
      if (e.key === 'Tab' && dialogRef.current) {
        e.preventDefault()
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.tabIndex !== -1)
        if (focusables.length === 0) return
        const current = document.activeElement as HTMLElement | null
        const idx = focusables.indexOf(current ?? focusables[0])
        const nextIdx = e.shiftKey
          ? (idx - 1 + focusables.length) % focusables.length
          : (idx + 1) % focusables.length
        focusables[nextIdx]?.focus()
      }
    }
    window.addEventListener('keydown', handler)
    return () => {
      window.removeEventListener('keydown', handler)
      const target = returnFocusRef.current
      returnFocusRef.current = null
      target?.focus()
    }
  }, [open, onClose])

  useEffect(() => {
    if (!open || !dialogRef.current) return
    dialogRef.current.focus()
  }, [open])

  // Reset form state whenever the sheet is opened so a prior report does not leak in.
  useEffect(() => {
    const wasOpen = prevOpen.current
    prevOpen.current = open
    if (!open || wasOpen) return
    setMinutes(null)
    setCustomMinutes('')
    setIsCustom(false)
    setLane('standard')
    setSubmitted(false)
    setError(null)
    setCustomError(null)
    setPickedAirport('')
    clientReportIdRef.current =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `rpt-${Date.now()}-${Math.random().toString(36).slice(2)}`
  }, [open])

  const handleCustomChange = useCallback((value: string) => {
    setCustomMinutes(value)
    const v = parseCustomMinutes(value)
    if (v === null) {
      setCustomError(CUSTOM_MINUTES_ERROR)
      return
    }
    setCustomError(null)
  }, [])

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    setCustomError(null)
    try {
      await submitWaitTimeReport({
        airport: effectiveAirportCode,
        checkpoint: activeCheckpoint,
        waitMinutes: reportedMinutes,
        ...(lane !== 'standard' ? { reportType: lane } : {}),
        clientReportId: clientReportIdRef.current || undefined,
      })
      setSubmitted(true)
      onReported()
      window.setTimeout(() => {
        setSubmitted(false)
        onClose()
      }, 2000)
    } catch (err) {
      const seconds = extractRateLimitSeconds(err)
      if (seconds !== null) {
        setRateLimitUntil(Date.now() + seconds * 1000)
        setError(null)
      } else {
        // API unreachable: queue the report for offline sync (TIR-2123).
        // Falls back to IndexedDB so the traveler's report is never lost.
        const queued = await addReportToQueue({
          checkpointId: checkpointId ?? activeCheckpoint,
          minutes: reportedMinutes,
          source: 'crowd',
          ...(lane !== 'standard' ? { reportType: lane } : {}),
          reportedAt: new Date().toISOString(),
        })
        if (queued.success) {
          setError(null)
          setSubmitted(true)
          onReported()
          window.setTimeout(() => {
            setSubmitted(false)
            onClose()
          }, 2000)
        } else {
          setError('Could not submit your report. Please try again.')
        }
      }
    } finally {
      setSubmitting(false)
    }
  }, [
    canSubmit,
    effectiveAirportCode,
    activeCheckpoint,
    reportedMinutes,
    lane,
    onReported,
    onClose,
    checkpointId,
  ])

  const level: WaitLevel | null = reportedMinutes === null ? null : waitLevel(reportedMinutes)

  if (!open) return null

  return (
    <div
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-sheet-title"
      ref={dialogRef}
      className="fixed inset-0 z-30 flex items-end justify-center sm:items-center"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label="Close report dialog"
        onClick={onClose}
        className="absolute inset-0 bg-slate-900/50"
      />
      <div
        className="relative w-full rounded-t-3xl bg-white p-5 shadow-2xl sm:max-w-md sm:rounded-3xl"
      >
        <div className="mx-auto mb-4 h-1.5 w-10 rounded-full bg-slate-200 sm:hidden" />
        <div className="flex items-start justify-between">
          <div>
            <h2 id="report-sheet-title" className="text-lg font-semibold text-slate-900">
              Report wait time
            </h2>
            <p className="mt-0.5 text-sm text-slate-500">
              {effectiveAirportCode || 'Select an airport'} · {activeCheckpoint}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-12 w-12 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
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

        {submitted ? (
          <p
            id="report-sheet-confirmation"
            role="status"
            aria-live="polite"
            className="mt-6 rounded-xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-900"
          >
            Thanks! Your report is live.
          </p>
        ) : (
          <>
            {pickerMode && (
              <label className="mt-5 block">
                <span className="text-sm font-semibold text-slate-700">Airport</span>
                <select
                  data-testid="airport-picker"
                  value={effectiveAirportCode}
                  onChange={(e) => setPickedAirport(e.target.value)}
                  className="mt-2 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  {effectiveAirportCode === '' && (
                    <option value="">Select an airport</option>
                  )}
                  {AIRPORTS.map((a) => (
                    <option key={a.code} value={a.code}>
                      {a.code} · {a.city}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!checkpoint && (
              <label className="mt-5 block">
                <span className="text-sm font-semibold text-slate-700">Checkpoint</span>
                <select
                  data-testid="checkpoint-picker"
                  value={effectivePick}
                  onChange={(e) => setPickedCheckpoint(e.target.value)}
                  disabled={options.length === 0}
                  className="mt-2 h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:bg-slate-100"
                >
                  {options.length === 0 && <option value="">No checkpoints configured</option>}
                  {options.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <fieldset className="mt-5">
              <legend className="text-sm font-semibold text-slate-700">
                How long is the line right now?
              </legend>
              <div
                role="radiogroup"
                aria-label="Wait time"
                className="mt-3 grid grid-cols-4 gap-2"
              >
                {WAIT_OPTIONS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={minutes === option && !isCustom}
                    onClick={() => {
                      setMinutes(option)
                      setIsCustom(false)
                      setCustomError(null)
                    }}
                    className={`h-12 rounded-xl border text-sm font-semibold transition focus:outline-none focus:ring-2 ${
                      minutes === option && !isCustom
                        ? 'border-brand-500 bg-brand-500 text-white focus:ring-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus:ring-brand-500'
                    }`}
                  >
                    {option === 60 ? '60' : option}
                  </button>
                ))}
                <button
                  key="custom"
                  type="button"
                  role="radio"
                  aria-checked={isCustom}
                  onClick={() => {
                    setIsCustom(true)
                    if (parseCustomMinutes(customMinutes) === null) {
                      setCustomError(CUSTOM_MINUTES_ERROR)
                    }
                  }}
                  className={`h-12 rounded-xl border text-sm font-semibold transition focus:outline-none focus:ring-2 ${
                    isCustom ? 'border-brand-500 bg-brand-500 text-white focus:ring-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus:ring-brand-500'
                  }`}
                >
                  Custom
                </button>
              </div>
              {isCustom && (
                <div className="mt-3">
                  <label htmlFor="custom-minutes" className="sr-only">
                    Custom wait time in minutes
                  </label>
                  <input
                    id="custom-minutes"
                    type="number"
                    min={CUSTOM_MINUTES_MIN}
                    max={CUSTOM_MAX_MINUTES}
                    aria-label="Custom wait time in minutes"
                    aria-invalid={customError !== null ? true : undefined}
                    aria-errormessage={customError ? 'custom-minutes-error' : undefined}
                    value={customMinutes}
                    onChange={(e) => handleCustomChange(e.target.value)}
                    className="h-12 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
                  />
                  {customError && (
                    <p id="custom-minutes-error" role="alert" className="mt-1 rounded-xl bg-red-50 p-2 text-xs text-red-900">
                      {customError}
                    </p>
                  )}
                </div>
              )}
            </fieldset>
            <fieldset className="mt-4">
              <legend className="text-sm font-semibold text-slate-700">Which lane are you in?</legend>
              <div
                role="radiogroup"
                aria-label="Security lane"
                className="mt-3 grid grid-cols-3 gap-2"
                data-testid="lane-type-picker"
              >
                {LANE_TYPES.map((type) => (
                  <button
                    key={type}
                    type="button"
                    role="radio"
                    aria-checked={lane === type}
                    onClick={() => setLane(type)}
                    data-testid={`lane-${type}`}
                    className={`h-12 rounded-xl border text-sm font-semibold transition focus:outline-none focus:ring-2 ${
                      lane === type
                        ? 'border-brand-500 bg-brand-500 text-white focus:ring-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus:ring-brand-500'
                    }`}
                  >
                    {LANE_BUTTON_LABELS[type]}
                  </button>
                ))}
              </div>
            </fieldset>
            <p className="mt-3 text-xs text-slate-500">
              {level === null ? (
                isCustom
                  ? 'Enter a valid wait time to see the estimated traffic level'
                  : 'Pick a wait time to see the estimated traffic level'
              ) : (
                <>
                  Estimated: <span className="font-semibold text-slate-700">{level} traffic</span>
                </>
              )}
            </p>
            {error && (
              <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-900">
                {error}
              </p>
            )}
            {rateLimited && (
              <p
                role="status"
                data-testid="rate-limit-countdown"
                className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900"
              >
                {formatWaitMessage(secondsLeft)}
              </p>
            )}
            <button
              type="button"
              onClick={handleSubmit}
              disabled={submitting || !canSubmit || rateLimited}
              className="mt-5 inline-flex h-12 w-full items-center justify-center rounded-xl bg-brand-500 text-base font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white disabled:bg-slate-300 disabled:text-slate-700 dark:disabled:bg-slate-700 dark:disabled:text-slate-300"
            >
              {submitLabel}
            </button>
          </>
        )}
      </div>
    </div>
  )
}
