// ReportSheet — report wait time dialog scoped to a specific checkpoint.
// Renders only when open; owned by ReportSheetContext provider.
// Checkpoint data is sourced from the shared airport data file.
import { useState, type ReactNode } from 'react'
import { checkpointsByAirport } from '../data/airports.json'
import { apiUrl } from '../lib/apiUrl'

interface ReportSheetProps {
  open: boolean
  airportCode: string
  checkpoint?: string
  onClose: () => void
  onReported?: () => void
  children?: ReactNode
}

const WAIT_TIME_OPTIONS: number[] = [5, 10, 15, 20, 30]

export function ReportSheet({
  open,
  airportCode,
  checkpoint,
  onClose,
  onReported,
  children,
}: ReportSheetProps) {
  if (!open) return null

  const checkpoints =
    checkpointsByAirport[airportCode as keyof typeof checkpointsByAirport] ?? []
  const selectedCheckpoint = checkpoint ?? checkpoints[0] ?? 'checkpoint'
  const [waitMinutes, setWaitMinutes] = useState<number | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  const handleSubmit = async () => {
    if (waitMinutes === null) return
    try {
      const res = await fetch(apiUrl('/api/wait-times/report'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          checkpointId: selectedCheckpoint,
          airportCode,
          waitMinutes: waitMinutes,
          reportedAt: new Date().toISOString(),
        }),
      })
      if (!res.ok) {
        throw new Error(`Report submission failed: ${res.status}`)
      }
      setSubmitted(true)
      onReported?.()
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Submission failed')
    }
  }

  if (submitted) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-50 flex items-center justify-center"
        onClick={onClose}
      >
        <div
          className="bg-white p-6 rounded-lg shadow-lg"
          onClick={(e) => e.stopPropagation()}
        >
          <h2>Report wait time</h2>
          <p>{`${airportCode} · ${selectedCheckpoint}`}</p>
          <p>Thanks! Your report is live.</p>
          <button type="button" onClick={onClose} className="mt-4">
            Close
          </button>
        </div>
      </div>
    )
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center"
      onClick={onClose}
    >
      <div
        className="bg-white p-6 rounded-lg shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <h2>Report wait time</h2>
        <p>{`${airportCode} · ${selectedCheckpoint}`}</p>
        <p>Pick a wait time</p>
        <select data-testid="checkpoint-picker" className="mt-2 mb-4 p-2 border rounded">
          {checkpoints.map((cp) => (
            <option key={cp} value={cp}>
              {cp}
            </option>
          ))}
        </select>
        <fieldset className="mt-2 mb-4">
          <legend className="sr-only">Wait time</legend>
          {WAIT_TIME_OPTIONS.map((min) => (
            <label key={min} className="flex items-center gap-2 block">
              <input
                type="radio"
                name="wait-minutes"
                value={min}
                aria-label={String(min)}
                checked={waitMinutes === min}
                onChange={() => setWaitMinutes(min)}
              />
              {min} minutes
            </label>
          ))}
        </fieldset>
        {submitError && (
          <p className="text-red-600 text-sm mt-1" role="alert">
            {submitError}
          </p>
        )}
        <button
          type="button"
          onClick={handleSubmit}
          disabled={waitMinutes === null}
          className="px-4 py-2 border rounded text-sm disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Submit report
        </button>
        {children}
        <button type="button" onClick={onClose} className="mt-4">
          Close
        </button>
      </div>
    </div>
  )
}

export default ReportSheet
