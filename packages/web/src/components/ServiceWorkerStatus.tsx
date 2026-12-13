import { useEffect, useState } from 'react'
import {
  getServiceWorkerRegistrationStatus,
  retryServiceWorkerRegistration,
  subscribeServiceWorkerRegistrationStatus,
  type ServiceWorkerRegistrationStatus,
} from '../lib/swRegister'

interface ServiceWorkerStatusProps {
  status?: ServiceWorkerRegistrationStatus
  onRetry?: () => void
  suppressed?: boolean
}

export function ServiceWorkerStatus({
  status: controlledStatus,
  onRetry,
  suppressed = false,
}: ServiceWorkerStatusProps = {}) {
  const [status, setStatus] = useState<ServiceWorkerRegistrationStatus | null>(
    controlledStatus ?? getServiceWorkerRegistrationStatus(),
  )

  useEffect(() => {
    if (controlledStatus !== undefined) {
      setStatus(controlledStatus)
      return
    }
    return subscribeServiceWorkerRegistrationStatus(setStatus)
  }, [controlledStatus])

  if (suppressed || (status !== 'timeout' && status !== 'failed')) {
    return null
  }

  const retry = () => {
    if (onRetry) {
      onRetry()
      return
    }
    retryServiceWorkerRegistration()
  }

  const timedOut = status === 'timeout'

  return (
    <div
      role="status"
      aria-live="polite"
      aria-labelledby="service-worker-status-title"
      className="fixed bottom-20 right-4 z-30 flex max-w-sm items-start gap-3 rounded-2xl border border-amber-200 bg-white p-3.5 shadow-lg"
      data-testid="service-worker-status"
    >
      <svg aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 15h-2v-2h2v2Zm0-4h-2V7h2v6Z" />
      </svg>
      <div className="min-w-0 flex-1">
        <p id="service-worker-status-title" className="text-sm font-semibold text-slate-900">
          {timedOut ? 'Offline support is taking longer than expected' : 'Offline support could not start'}
        </p>
        <p className="mt-0.5 text-xs text-slate-500">
          You can keep using wait times while connected. Retry to try offline support again.
        </p>
        <button
          type="button"
          onClick={retry}
          className="mt-2.5 h-11 rounded-xl bg-brand-500 px-4 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          Retry
        </button>
      </div>
    </div>
  )
}
