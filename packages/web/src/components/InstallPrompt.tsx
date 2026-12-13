import { useEffect, useRef, useState } from 'react'
import {
  DISMISS_COOLDOWN_MS,
  UNSUPPORTED_BROWSER_MESSAGE,
  UNSUPPORTED_DETECT_MS,
  browserSupportsInstallPrompt,
  isUnsupportedBrowser,
  runInstallFlow,
  shouldShowInstall,
  shouldShowManualGuidance,
} from '../lib/installGate'
import { useReportSheet } from '../contexts/ReportSheetContext'

// The browser fires beforeinstallprompt only when the manifest + service
// worker + engagement criteria all pass; stashing the event defers Chrome's
// mini-infobar so the app controls WHEN. Dismissal silences the chip for the
// cooldown (persisted in localStorage so the traveler is not re-nagged on
// every visit).

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

interface InstallPromptProps {
  suppressed?: boolean
}

type InstallView = 'prompt' | 'cancelled' | 'manual'

const DISMISS_KEY = 'flyby.install.dismissedUntil'

// Not every environment has matchMedia (jsdom does not implement it, and
// older browsers lack display-mode), so every use is feature-detected: a
// missing matchMedia must never take the app down with it.
function isStandalone(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(display-mode: standalone)').matches
}

function readDismissedUntil(): number | null {
  try {
    const raw = window.localStorage.getItem(DISMISS_KEY)
    if (!raw) return null
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : null
  } catch {
    return null
  }
}

function writeDismissedUntil(until: number): void {
  try {
    window.localStorage.setItem(DISMISS_KEY, String(until))
  } catch {
    // private mode etc. - dismiss becomes session-only, acceptable.
  }
}

function manualInstructions(userAgent: string, unsupportedBrowser: boolean): string {
  if (/iPhone|iPad|iPod/i.test(userAgent)) {
    return 'Tap Share, then Add to Home Screen.'
  }
  if (unsupportedBrowser) {
    return 'Open Flyby in a supported browser to install it.'
  }
  return 'Use your browser menu to add Flyby to your home screen.'
}

export function InstallPrompt({ suppressed = false }: InstallPromptProps = {}) {
  // Suppressed while a modal owns the screen (the report sheet): the prompt
  // must never sit on top of a dialog the traveler is trying to complete.
  const { open: reportSheetOpen } = useReportSheet()
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [installed, setInstalled] = useState<boolean>(isStandalone)
  const [dismissedUntil, setDismissedUntil] = useState<number | null>(() => readDismissedUntil())
  const [busy, setBusy] = useState(false)
  const [detected, setDetected] = useState(false)
  const [view, setView] = useState<InstallView>('prompt')
  const userAgent = navigator.userAgent
  const browserSupportsPrompt = useRef(
    browserSupportsInstallPrompt(userAgent, /Chrome\/|Chromium\/|Edg\//i.test(userAgent)),
  ).current
  const unsupportedBrowser = useRef(isUnsupportedBrowser(userAgent)).current
  const installUnsupported = unsupportedBrowser || !browserSupportsPrompt

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault()
      const candidate = event as BeforeInstallPromptEvent
      if (typeof candidate.prompt !== 'function' || !('userChoice' in candidate)) {
        setView('manual')
        return
      }
      setDeferredPrompt(candidate)
      setView('prompt')
    }
    const onInstalled = () => {
      setInstalled(true)
      setDeferredPrompt(null)
      setView('prompt')
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onInstalled)
    // The display-mode can flip on install completion in some browsers.
    const media =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null
    const onDisplayMode = (e: MediaQueryListEvent) => setInstalled(e.matches)
    media?.addEventListener('change', onDisplayMode)
    const detectTimer = setTimeout(() => setDetected(true), UNSUPPORTED_DETECT_MS)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
      media?.removeEventListener('change', onDisplayMode)
      clearTimeout(detectTimer)
    }
  }, [])

  if (suppressed || reportSheetOpen) {
    return null
  }

  const signals = {
    promptCaptured: deferredPrompt !== null,
    installed,
    dismissedUntil,
    now: Date.now(),
  }
  const showInstall = view === 'prompt' && shouldShowInstall(signals)
  const showManual =
    view === 'manual' ||
    (!showInstall &&
      detected &&
      shouldShowManualGuidance({
        ...signals,
        browserSupportsPrompt,
        unsupportedBrowser: installUnsupported,
      }))

  if (!showInstall && !showManual && view !== 'cancelled') {
    return null
  }

  const dismiss = () => {
    const until = Date.now() + DISMISS_COOLDOWN_MS
    setDismissedUntil(until)
    writeDismissedUntil(until)
    setView('prompt')
  }

  const install = async () => {
    if (!deferredPrompt || busy) return
    setBusy(true)
    try {
      const outcome = await runInstallFlow(deferredPrompt)
      if (outcome === 'accepted') {
        setInstalled(true)
        setDeferredPrompt(null)
        setView('prompt')
      } else if (outcome === 'dismissed') {
        setView('cancelled')
      } else {
        setDeferredPrompt(null)
        setView('manual')
      }
    } finally {
      setBusy(false)
    }
  }

  if (view === 'cancelled') {
    return (
      <div
        role="status"
        aria-labelledby="install-cancelled-title"
        className="fixed bottom-4 left-4 z-20 flex max-w-xs items-start gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-lg"
        data-testid="install-cancelled"
      >
        <svg aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" viewBox="0 0 24 24" fill="currentColor">
          <path d="M21 16v-2l-8-2.5V6.5a1.5 1.5 0 0 0-3 0v5L2 14v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16Z" />
        </svg>
        <div className="min-w-0 flex-1">
          <p id="install-cancelled-title" className="text-sm font-semibold text-slate-900">
            Install cancelled
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            No problem — you can try again without leaving this screen.
          </p>
          <div className="mt-2.5 flex gap-2">
            <button
              type="button"
              onClick={install}
              disabled={busy}
              className="h-11 flex-1 rounded-xl bg-brand-500 px-3 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white disabled:bg-slate-300 disabled:text-slate-700"
            >
              {busy ? 'Opening…' : 'Try again'}
            </button>
            <button
              type="button"
              onClick={dismiss}
              className="h-11 rounded-xl px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              Not now
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (showManual) {
    return (
      <div
        role="status"
        aria-labelledby="install-guidance-title"
        className="fixed bottom-4 left-4 z-20 flex max-w-xs items-start gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-lg"
        data-testid="install-guidance"
      >
        <svg aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" viewBox="0 0 24 24" fill="currentColor">
          <path d="M21 16v-2l-8-2.5V6.5a1.5 1.5 0 0 0-3 0v5L2 14v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16Z" />
        </svg>
        <div className="min-w-0 flex-1">
          <p id="install-guidance-title" className="text-sm font-semibold text-slate-900">
            Add Flyby to your home screen
          </p>
          {installUnsupported ? (
            <p className="mt-0.5 text-xs font-medium text-slate-700">{UNSUPPORTED_BROWSER_MESSAGE}</p>
          ) : null}
          <p className="mt-0.5 text-xs text-slate-500">
            You can still use wait times and reports in this browser.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {manualInstructions(userAgent, unsupportedBrowser)}
          </p>
          <div className="mt-2.5 flex gap-2">
            <button
              type="button"
              onClick={dismiss}
              className="h-11 rounded-xl bg-brand-500 px-3 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              Got it
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      role="status"
      aria-labelledby="install-prompt-title"
      className="fixed bottom-4 left-4 z-20 flex max-w-xs items-start gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-lg"
      data-testid="install-prompt"
    >
      <svg aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-brand-700" viewBox="0 0 24 24" fill="currentColor">
        <path d="M21 16v-2l-8-2.5V6.5a1.5 1.5 0 0 0-3 0v5L2 14v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-5.5L21 16Z" />
      </svg>
      <div className="min-w-0 flex-1">
        <p id="install-prompt-title" className="text-sm font-semibold text-slate-900">
          Install Flyby
        </p>
        <p className="mt-0.5 text-xs text-slate-500">
          Add Flyby to your home screen for one-tap access to checkpoint wait times.
        </p>
        <div className="mt-2.5 flex gap-2">
          <button
            type="button"
            onClick={install}
            disabled={busy}
            className="h-11 flex-1 rounded-xl bg-brand-500 px-3 text-sm font-semibold text-white transition hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-white disabled:bg-slate-300 disabled:text-slate-700"
          >
            {busy ? 'Opening…' : 'Install'}
          </button>
          <button
            type="button"
            onClick={dismiss}
            className="h-11 rounded-xl px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  )
}
