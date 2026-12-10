import { describe, expect, it, vi } from 'vitest'
import { getWaitTimesSummary } from './summary'
import { apiFetch } from './client'

vi.mock('./client', () => ({ apiFetch: vi.fn() }))

describe('summary request sharing', () => {
  it('shares concurrent requests but fetches again after success', async () => {
    const data = { airports: [], airportCount: 0 }
    vi.mocked(apiFetch).mockReset().mockResolvedValue(data)
    const first = getWaitTimesSummary()
    const second = getWaitTimesSummary()
    expect(apiFetch).toHaveBeenCalledTimes(1)
    expect(await Promise.all([first, second])).toEqual([data, data])
    await getWaitTimesSummary()
    expect(apiFetch).toHaveBeenCalledTimes(2)
  })

  it('allows a new request after a shared failure', async () => {
    vi.mocked(apiFetch).mockReset().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ airports: [], airportCount: 0 })
    const first = getWaitTimesSummary()
    const second = getWaitTimesSummary()
    expect(apiFetch).toHaveBeenCalledTimes(1)
    await Promise.all([expect(first).rejects.toThrow('offline'), expect(second).rejects.toThrow('offline')])
    await expect(getWaitTimesSummary()).resolves.toEqual({ airports: [], airportCount: 0 })
    expect(apiFetch).toHaveBeenCalledTimes(2)
  })
})
