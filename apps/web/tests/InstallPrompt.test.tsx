import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import '@testing-library/jest-dom'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { InstallPrompt } from '../src/components/InstallPrompt'
import { DISMISS_COOLDOWN_MS, UNSUPPORTED_DETECT_MS, PROMPT_TIMEOUT_MS } from '../src/lib/installGate'

// apps/web's vitest.setup replaces localStorage/matchMedia with bare mocks;
// give this suite a real in-memory store and a spec-shaped matchMedia.
let store: Map<string, string>

const reportSheetState = { open: false }

vi.mock('../src/contexts/ReportSheetContext', () => ({
  useReportSheet: () => reportSheetState,
}))

const CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36'
const IOS_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15'

function fireBeforeInstallPrompt() {
  const event = new Event('beforeinstallprompt') as Event & {
    prompt: () => Promise<void>
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
  }
  event.prompt = vi.fn().mockResolvedValue(undefined)
  event.userChoice = Promise.resolve({ outcome: 'accepted' })
  act(() => {
    window.dispatchEvent(event)
  })
  return event
}

function setUserAgent(ua: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
}

const originalMatchMedia = window.matchMedia
const originalChrome = (window as unknown as { chrome?: unknown }).chrome

beforeEach(() => {
  vi.restoreAllMocks()
  store = new Map()
  vi.spyOn(window.localStorage, 'getItem').mockImplementation((k: string) => store.get(k) ?? null)
  vi.spyOn(window.localStorage, 'setItem').mockImplementation((k: string, v: string) => {
    store.set(k, String(v))
  })
  vi.spyOn(window.localStorage, 'clear').mockImplementation(() => store.clear())
  reportSheetState.open = false
  setUserAgent(CHROME_UA)
  Object.defineProperty(window, 'chrome', { value: {}, configurable: true })
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
})

afterEach(() => {
  vi.useRealTimers()
  window.matchMedia = originalMatchMedia
  Object.defineProperty(window, 'chrome', { value: originalChrome, configurable: true })
})

describe('InstallPrompt (TIR-2020: no repeated install prompt)', () => {
  it('renders nothing when the browser has not offered a prompt', () => {
    const { container } = render(<InstallPrompt />)
    expect(container.firstChild).toBeNull()
  })

  it('shows the native prompt only after beforeinstallprompt fires', () => {
    render(<InstallPrompt />)
    expect(screen.queryByTestId('install-prompt')).toBeNull()
    fireBeforeInstallPrompt()
    expect(screen.getByTestId('install-prompt')).toBeInTheDocument()
  })

  it('dismissal persists a cooldown in localStorage and hides the prompt', () => {
    render(<InstallPrompt />)
    fireBeforeInstallPrompt()
    fireEvent.click(screen.getByRole('button', { name: /not now/i }))
    expect(screen.queryByTestId('install-prompt')).toBeNull()
    const stored = Number(window.localStorage.getItem('flyby.install.dismissedUntil'))
    expect(stored).toBeGreaterThan(Date.now())
    expect(stored - Date.now()).toBeLessThanOrEqual(DISMISS_COOLDOWN_MS)
  })

  it('stays hidden on remount during the cooldown (no re-nag on the next visit)', () => {
    window.localStorage.setItem('flyby.install.dismissedUntil', String(Date.now() + DISMISS_COOLDOWN_MS))
    const { container } = render(<InstallPrompt />)
    fireBeforeInstallPrompt()
    expect(container.firstChild).toBeNull()
  })

  it('never nags when already installed (standalone display-mode)', () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(display-mode: standalone)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
    const { container } = render(<InstallPrompt />)
    fireBeforeInstallPrompt()
    expect(container.firstChild).toBeNull()
  })

  it('is suppressed while the report sheet is open', () => {
    reportSheetState.open = true
    const { container } = render(<InstallPrompt />)
    fireBeforeInstallPrompt()
    expect(container.firstChild).toBeNull()
  })

  it('shows manual iOS guidance after the detect window when unsupported', () => {
    vi.useFakeTimers()
    setUserAgent(IOS_UA)
    Object.defineProperty(window, 'chrome', { value: undefined, configurable: true })
    render(<InstallPrompt />)
    expect(screen.queryByTestId('install-guidance')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(UNSUPPORTED_DETECT_MS + 10)
    })
    expect(screen.getByTestId('install-guidance')).toBeInTheDocument()
    expect(screen.getByText(/share, then add to home screen/i)).toBeInTheDocument()
  })

  it('does not show manual guidance in a supporting browser after the detect window', () => {
    vi.useFakeTimers()
    render(<InstallPrompt />)
    act(() => {
      vi.advanceTimersByTime(UNSUPPORTED_DETECT_MS + 10)
    })
    expect(screen.queryByTestId('install-guidance')).toBeNull()
  })

  it('manual guidance dismissal also respects the cooldown', () => {
    vi.useFakeTimers()
    setUserAgent(IOS_UA)
    Object.defineProperty(window, 'chrome', { value: undefined, configurable: true })
    render(<InstallPrompt />)
    act(() => {
      vi.advanceTimersByTime(UNSUPPORTED_DETECT_MS + 10)
    })
    fireEvent.click(screen.getByRole('button', { name: /got it/i }))
    expect(screen.queryByTestId('install-guidance')).toBeNull()
    expect(Number(window.localStorage.getItem('flyby.install.dismissedUntil'))).toBeGreaterThan(Date.now())
  })

  it('falls back to manual guidance when prompt() hangs past the timeout', async () => {
    vi.useFakeTimers()
    render(<InstallPrompt />)
    const event = fireBeforeInstallPrompt()
    event.prompt = vi.fn().mockImplementation(() => new Promise(() => {}))
    event.userChoice = new Promise(() => {})
    fireEvent.click(screen.getByRole('button', { name: /^install$/i }))
    await act(async () => {
      vi.advanceTimersByTime(PROMPT_TIMEOUT_MS + 10)
    })
    expect(screen.getByTestId('install-guidance')).toBeInTheDocument()
  })

  it('falls back to manual guidance when prompt() throws', async () => {
    render(<InstallPrompt />)
    const event = fireBeforeInstallPrompt()
    event.prompt = vi.fn().mockRejectedValue(new Error('consumed'))
    event.userChoice = Promise.resolve({ outcome: 'dismissed' })
    fireEvent.click(screen.getByRole('button', { name: /^install$/i }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByTestId('install-guidance')).toBeInTheDocument()
  })

  it('marks installed and hides after an accepted install', async () => {
    render(<InstallPrompt />)
    fireBeforeInstallPrompt()
    fireEvent.click(screen.getByRole('button', { name: /^install$/i }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByTestId('install-prompt')).toBeNull()
  })

  it('keeps every touch target at least 44px tall', () => {
    render(<InstallPrompt />)
    fireBeforeInstallPrompt()
    for (const button of screen.getAllByRole('button')) {
      expect(button.className).toContain('h-11')
    }
  })
})
