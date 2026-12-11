// Service Worker registration helper
// Handles registration, update notifications, and offline/online event propagation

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

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) {
    return
  }

  // Listen for controller changes (new service worker activated)
  const handleControllerChange = createControllerChangeHandler(
    () => window.location.reload(),
    Boolean(navigator.serviceWorker.controller),
  );
  navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

  // Register the service worker
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((registration) => {
        // Handle service worker updates
        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing
          if (!newWorker) return

          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              // New update available — dispatch custom event for UI to handle
              window.dispatchEvent(new CustomEvent('sw-update-available'))
            }
          })
        })

        // Check for updates every 60 minutes
        setInterval(() => {
          registration.update().catch((err: Error) => {
            console.warn('Service worker update check failed:', err)
          })
        }, 60 * 60 * 1000)
      })
      .catch((error) => {
        console.warn('Service worker registration failed:', error)
      })
  })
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
