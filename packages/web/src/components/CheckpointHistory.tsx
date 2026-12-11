import { useEffect, useState } from 'react'
import { getCheckpointHistory, parseCheckpointHistoryResponse } from '../api/history'
import type { CheckpointHistoryPoint } from '../api/history'
import { useOnlineStatus } from '../hooks/useOnlineStatus'
import { WaitHistoryChart } from './WaitHistoryChart'

interface CheckpointHistoryProps {
  checkpointId: string
  onReport?: () => void
}

type HistoryState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'offline' }
  | { status: 'error' }
  | { status: 'ready'; points: CheckpointHistoryPoint[]; reportCount: number }

// Collapsible per-checkpoint 4-hour history (ported from the deploy tree,
// TIR-2128). The rolling average loads on first expand, so an airport page
// with many cards never fires history calls until a traveler asks. Terminal
// states only: loading always settles to ready / error / offline (apiFetch
// carries a client-side timeout budget), never lingers.
export function CheckpointHistory({ checkpointId, onReport }: CheckpointHistoryProps) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<HistoryState>({ status: 'idle' })
  const [retry, setRetry] = useState(0)
  const online = useOnlineStatus()

  useEffect(() => {
    if (!open) return
    if (!online) {
      setState({ status: 'offline' })
      return
    }

    let cancelled = false
    const controller = new AbortController()
    setState({ status: 'loading' })
    getCheckpointHistory(checkpointId, 4, 30, controller.signal)
      .then((response) => {
        const parsed = parseCheckpointHistoryResponse(response)
        if (cancelled) return
        setState({
          status: 'ready',
          points: parsed.points,
          reportCount: parsed.reportCount,
        })
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' })
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [open, checkpointId, retry, online])

  return (
    <div className="mt-3 border-t border-slate-100 pt-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-11 items-center gap-1 rounded-lg text-sm font-semibold text-brand-700 transition hover:text-brand-900 focus:outline-none focus:ring-2 focus:ring-brand-500"
      >
        <svg
          aria-hidden="true"
          className={`h-4 w-4 transition-transform ${open ? 'rotate-90' : ''}`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
        >
          <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {open ? 'Hide history' : '4-hour history'}
      </button>

      {open && (
        <div className="mt-2" data-testid="checkpoint-history-panel">
          {(state.status === 'idle' || state.status === 'loading') && (
            <div role="status" data-testid="wait-history-loading">
              <p className="text-xs text-slate-500">Loading the last 4 hours…</p>
              <div aria-hidden="true" className="mt-2 h-24 animate-pulse rounded-lg bg-slate-100" />
            </div>
          )}
          {state.status === 'offline' && (
            <div role="alert" data-testid="wait-history-offline">
              <p className="text-xs text-slate-500">
                You appear to be offline. Reconnect to load 4-hour history.
              </p>
              <button
                type="button"
                onClick={() => setRetry((n) => n + 1)}
                className="mt-2 min-h-11 text-sm font-semibold text-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                Try again
              </button>
            </div>
          )}
          {state.status === 'error' && (
            <div role="alert" data-testid="wait-history-error">
              <p className="text-xs text-slate-500">
                Could not load 4-hour history. The API may be waking up. Try again in a moment.
              </p>
              <button
                type="button"
                onClick={() => setRetry((n) => n + 1)}
                className="mt-2 min-h-11 text-sm font-semibold text-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                Retry history
              </button>
            </div>
          )}
          {state.status === 'ready' && (
            <>
              <WaitHistoryChart history={state.points} />
              {state.points.length === 0 && onReport && (
                <button
                  type="button"
                  onClick={onReport}
                  className="min-h-11 text-sm font-semibold text-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  Report a wait time
                </button>
              )}
              <p className="mt-1 text-xs text-slate-500">
                {state.reportCount === 0
                  ? 'Averages per 30-minute bucket, from crowdsourced reports'
                  : `${state.reportCount} report${state.reportCount === 1 ? '' : 's'} in the last 4 hours · averages per 30-minute bucket`}
              </p>
            </>
          )}
        </div>
      )}
    </div>
  )
}
