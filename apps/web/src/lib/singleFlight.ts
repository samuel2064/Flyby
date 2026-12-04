// Single-flight fetching (TIR-1683): concurrent callers for the same key share
// one in-flight request instead of each issuing their own. A route whose load
// effect runs more than once for the same airport (a double-mount, or the
// StrictMode mount/unmount/mount cycle in development) issues one network
// request, not two.
//
// The flight is reference-counted: the underlying request is aborted only when
// the last caller releases it, so a caller that stays mounted (e.g. the second
// StrictMode mount) still gets a result while the request that the first mount
// abandoned is cancelled rather than left to settle.

export interface SingleFlight<T> {
  promise: Promise<T>
  // Release this caller's claim. The request aborts when no callers remain.
  // Idempotent per caller.
  release: () => void
}

interface FlightEntry {
  callers: number
  controller: AbortController
  promise: Promise<unknown>
}

const flights = new Map<string, FlightEntry>()

export function singleFlight<T>(
  key: string,
  run: (signal: AbortSignal) => Promise<T>,
): SingleFlight<T> {
  const existing = flights.get(key)
  if (existing) {
    existing.callers += 1
    return {
      promise: existing.promise as Promise<T>,
      release: makeRelease(key),
    }
  }

  const controller = new AbortController()
  const entry: FlightEntry = {
    callers: 1,
    controller,
    // The entry unregisters itself once settled, so a later call for the same
    // key starts a fresh request instead of joining a dead one.
    promise: (async () => {
      try {
        return await run(controller.signal)
      } finally {
        flights.delete(key)
      }
    })(),
  }
  flights.set(key, entry)

  return {
    promise: entry.promise as Promise<T>,
    release: makeRelease(key),
  }
}

function makeRelease(key: string): () => void {
  let released = false
  return () => {
    if (released) return
    released = true
    const entry = flights.get(key)
    if (!entry) return
    entry.callers -= 1
    if (entry.callers <= 0) {
      // Abort before unregistering: a caller arriving after this point must
      // start a fresh request, never join one that is already cancelling.
      entry.controller.abort()
      flights.delete(key)
    }
  }
}

// Test-only escape hatch: drop every in-flight entry.
export function __resetFlightsForTest(): void {
  flights.clear()
}