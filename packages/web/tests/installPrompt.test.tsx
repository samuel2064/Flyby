import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { InstallPrompt } from '../src/components/InstallPrompt'
import { ReportSheetProvider, useReportSheet } from '../src/contexts/ReportSheetContext'
import { DISMISS_COOLDOWN_MS } from '../src/lib/installGate'

// The install prompt is the one piece of chrome the traveler can dismiss, so
// it has to behave: never sit on top of the report sheet, never re-nag after
// a dismissal, and never appear when the browser did not offer an install.

interface DeferredPromptStub extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

function makeEvent(): DeferredPromptStub {
  const event = new Event('beforeinstallprompt') as DeferredPromptStub
  event.prompt = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(event, 'userChoice', {
    value: Promise.resolve({ outcome: 'dismissed' as const }),
  })
  return event
}

function OpenSheet() {
  const { openReportSheet } = useReportSheet()
  return (
    <button type="button" onClick={() => openReportSheet('ATL')}>
      open the sheet
    </button>
  )
}

function renderPrompt() {
  return render(
    <ReportSheetProvider>
      <InstallPrompt />
      <OpenSheet />
    </ReportSheetProvider>,
  )
}

describe('InstallPrompt', () => {
  beforeEach(() => {
    window.localStorage.clear()
    // jsdom has no matchMedia; the component reads it on mount.
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('stays hidden until the browser offers an install', () => {
    renderPrompt()
    expect(screen.queryByTestId('install-prompt')).toBeNull()
  })

  it('appears once the browser offers an install', async () => {
    renderPrompt()
    window.dispatchEvent(makeEvent())
    await waitFor(() => {
      expect(screen.getByTestId('install-prompt')).toBeDefined()
    })
    expect(screen.getByRole('button', { name: 'Install' })).toBeDefined()
  })

  it('never sits on top of the report sheet', async () => {
    renderPrompt()
    window.dispatchEvent(makeEvent())
    await waitFor(() => {
      expect(screen.getByTestId('install-prompt')).toBeDefined()
    })

    fireEvent.click(screen.getByRole('button', { name: 'open the sheet' }))
    await waitFor(() => {
      expect(screen.queryByTestId('install-prompt')).toBeNull()
    })
  })

  it('stops asking for the cooldown after a dismissal', async () => {
    renderPrompt()
    window.dispatchEvent(makeEvent())
    await waitFor(() => {
      expect(screen.getByTestId('install-prompt')).toBeDefined()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    await waitFor(() => {
      expect(screen.queryByTestId('install-prompt')).toBeNull()
    })

    const until = Number(window.localStorage.getItem('flyby.install.dismissedUntil'))
    expect(Number.isFinite(until)).toBe(true)
    expect(until).toBeGreaterThan(Date.now())
    expect(until).toBeLessThanOrEqual(Date.now() + DISMISS_COOLDOWN_MS)
  })

  it('does not re-nag on the next visit while the cooldown lasts', async () => {
    window.localStorage.setItem(
      'flyby.install.dismissedUntil',
      String(Date.now() + DISMISS_COOLDOWN_MS),
    )
    renderPrompt()
    window.dispatchEvent(makeEvent())
    await waitFor(() => {
      expect(screen.queryByTestId('install-prompt')).toBeNull()
    })
  })
})
