// Service Worker registration helper
// Handles registration, update notifications, and offline/online event propagation

export const SERVICE_WORKER_REGISTRATION_TIMEOUT_MS = 10000

export type ServiceWorkerRegistrationStatus =
  | 'registering'
  | 'registered'
  | 'timeout'
  | 'failed'
  | 'unsupported'

export interface ServiceWorkerRegistrationHandle {
  retry: () => void
  dispose: () => void
}

export interface RegisterServiceWorkerOptions {
  timeoutMs?: number
  registrationUrl?: string
}

type ServiceWorkerStatusListener = (status: ServiceWorkerRegistrationStatus | null) => void

const statusListeners = new Set<ServiceWorkerStatusListener>()
let currentStatus: ServiceWorkerRegistrationStatus | null = null
let activeRegistration: ServiceWorkerRegistrationHandle | null = null

export class ServiceWorkerRegistrationTimeoutError extends Error {
  constructor() {
    super('Service worker registration timed out')
    this.name = 'ServiceWorkerRegistrationTimeoutError'
  }
}

export function getServiceWorkerRegistrationStatus(): ServiceWorkerRegistrationStatus | null {
  return currentStatus
}

export function subscribeServiceWorkerRegistrationStatus(
  listener: ServiceWorkerStatusListener,
): () => void {
  statusListeners.add(listener)
  listener(currentStatus)
  return () => statusListeners.delete(listener)
}

function publishStatus(status: ServiceWorkerRegistrationStatus): void {
  currentStatus = status
  statusListeners.forEach((listener) => listener(status))
}

/**
 * Decide what a `controllerchange` means.
 *
 * A page that is NOT controlled yet is the worker claiming this page for the
 * FIRST time. Reloading there would bounce the traveler off the page they
 * just opened - and destroy whatever they had typed (a half-filled report
 * sheet, a search query). A page that was already controlled is watching an
 * UPDATE take over, and it must reload or it keeps running the old bundle.
 *
 * The deploy tree's worker has no reload-on-claim behaviour at all; this
 * keeps the converged tree's update handling without the first-visit reload.
 */
export function createControllerChangeHandler(
  reload: () => void,
  initiallyControlled = false,
): () => void {
  let wasControlled = initiallyControlled;
  let refreshing = false;
  return () => {
    if (!wasControlled) {
      wasControlled = true;
      return;
    }
    if (refreshing) return;
    refreshing = true;
    reload();
  };
}

export function registerServiceWorker(
  options: RegisterServiceWorkerOptions = {},
): ServiceWorkerRegistrationHandle {
  activeRegistration?.dispose()

  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    publishStatus('unsupported')
    const handle: ServiceWorkerRegistrationHandle = {
      retry: () => publishStatus('unsupported'),
      dispose: () => {
        if (activeRegistration === handle) activeRegistration = null
      },
    }
    activeRegistration = handle
    return handle
  }

  const timeoutMs = options.timeoutMs ?? SERVICE_WORKER_REGISTRATION_TIMEOUT_MS
  const registrationUrl = options.registrationUrl ?? '/sw.js'
  const serviceWorker = navigator.serviceWorker
  let disposed = false
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  let updateIntervalId: ReturnType<typeof setInterval> | undefined

  const handleControllerChange = createControllerChangeHandler(
    () => window.location.reload(),
    Boolean(serviceWorker.controller),
  )
  serviceWorker.addEventListener('controllerchange', handleControllerChange)

  const clearRegistrationTimers = () => {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
    if (updateIntervalId !== undefined) clearInterval(updateIntervalId)
    timeoutId = undefined
    updateIntervalId = undefined
  }

  const attachUpdateHandling = (registration: ServiceWorkerRegistration) => {
    registration.addEventListener('updatefound', () => {
      const newWorker = registration.installing
      if (!newWorker) return

      newWorker.addEventListener('statechange', () => {
        if (newWorker.state === 'installed' && serviceWorker.controller) {
          window.dispatchEvent(new CustomEvent('sw-update-available'))
        }
      })
    })

    updateIntervalId = setInterval(() => {
      registration.update().catch((error: Error) => {
        console.warn('Service worker update check failed:', error)
      })
    }, 60 * 60 * 1000)
  }

  const attemptRegistration = () => {
    if (disposed) return
    clearRegistrationTimers()
    publishStatus('registering')

    const timeout = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new ServiceWorkerRegistrationTimeoutError()),
        timeoutMs,
      )
    })

    Promise.race([
      Promise.resolve().then(() => serviceWorker.register(registrationUrl)),
      timeout,
    ])
      .then((registration) => {
        if (disposed) return
        clearRegistrationTimers()
        publishStatus('registered')
        attachUpdateHandling(registration)
      })
      .catch((error: unknown) => {
        if (disposed) return
        clearRegistrationTimers()
        if (error instanceof ServiceWorkerRegistrationTimeoutError) {
          publishStatus('timeout')
          return
        }
        publishStatus('failed')
        console.warn('Service worker registration failed:', error)
      })
  }

  const handle: ServiceWorkerRegistrationHandle = {
    retry: attemptRegistration,
    dispose: () => {
      if (disposed) return
      disposed = true
      clearRegistrationTimers()
      serviceWorker.removeEventListener('controllerchange', handleControllerChange)
      if (activeRegistration === handle) activeRegistration = null
    },
  }

  activeRegistration = handle
  attemptRegistration()
  return handle
}

export function retryServiceWorkerRegistration(): void {
  activeRegistration?.retry()
}

/** Skip the waiting service worker and reload to apply update */
export async function applyServiceWorkerUpdate(): Promise<void> {
  if (!navigator.serviceWorker?.controller) return

  const registration = await navigator.serviceWorker.getRegistration()
  if (registration?.waiting) {
    // Tell the waiting service worker to skip waiting
    registration.waiting.postMessage({ type: 'SKIP_WAITING' })
  }
}
