import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ServiceWorkerStatus } from '../src/components/ServiceWorkerStatus'

describe('ServiceWorkerStatus', () => {
  it('shows a retry option when registration times out', () => {
    const retry = vi.fn()
    render(<ServiceWorkerStatus status="timeout" onRetry={retry} />)

    expect(screen.getByTestId('service-worker-status')).toBeDefined()
    expect(screen.getByText(/taking longer than expected/i)).toBeDefined()
    expect(screen.getByText(/using wait times while connected/i)).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('shows a retry option when registration fails', () => {
    const retry = vi.fn()
    render(<ServiceWorkerStatus status="failed" onRetry={retry} />)

    expect(screen.getByText(/could not start/i)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('stays hidden after successful registration', () => {
    render(<ServiceWorkerStatus status="registered" />)
    expect(screen.queryByTestId('service-worker-status')).toBeNull()
  })
})
