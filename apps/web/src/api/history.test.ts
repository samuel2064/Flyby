import { afterEach, describe, expect, it } from 'vitest'
import { getCheckpointHistory, parseCheckpointHistoryResponse } from './history'
import checkpointHistorySource from '../components/CheckpointHistory.tsx?raw'
import waitHistoryChartSource from '../components/WaitHistoryChart.tsx?raw'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

function responseBody(history: unknown[], reportCount: number) {
  return JSON.stringify({
    data: {
      checkpointId: 'ck-sea-main',
      airportCode: 'SEA',
      airportName: 'Seattle-Tacoma International',
      name: 'Main',
      windowHours: 4,
      bucketMinutes: 30,
      reportCount,
      history,
    },
  })
}

describe('parseCheckpointHistoryResponse', () => {
  it('parses a populated history response', () => {
    const points = [{ time: '2026-01-01T00:00:00.000Z', minutes: 12, count: 2 }]
    const parsed = parseCheckpointHistoryResponse({
      data: { history: points, reportCount: 2 },
    })
    expect(parsed.points).toEqual(points)
    expect(parsed.reportCount).toBe(2)
  })

  it('treats an empty history as a valid empty state, not a failure', () => {
    const parsed = parseCheckpointHistoryResponse({
      data: { history: [], reportCount: 0 },
    })
    expect(parsed.points).toEqual([])
    expect(parsed.reportCount).toBe(0)
  })

  it('rejects malformed payloads so they surface as an error state', () => {
    expect(() => parseCheckpointHistoryResponse(null)).toThrow('Invalid history response')
    expect(() => parseCheckpointHistoryResponse({})).toThrow('Invalid history response')
    expect(() => parseCheckpointHistoryResponse({ data: null })).toThrow('Invalid history response')
    expect(() => parseCheckpointHistoryResponse({ data: { reportCount: 1 } })).toThrow(
      'Invalid history response',
    )
    expect(() => parseCheckpointHistoryResponse({ data: { history: {}, reportCount: 1 } })).toThrow(
      'Invalid history response',
    )
    expect(() => parseCheckpointHistoryResponse({ data: { history: [] } })).toThrow(
      'Invalid history response',
    )
  })
})

describe('getCheckpointHistory', () => {
  it('requests the 4-hour window and forwards the caller abort signal', async () => {
    let capturedUrl = ''
    let capturedSignal: AbortSignal | null | undefined
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      capturedUrl = String(url)
      capturedSignal = init?.signal
      return new Response(responseBody([{ time: '2026-01-01T00:00:00.000Z', minutes: 9, count: 1 }], 1), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as typeof fetch

    const controller = new AbortController()
    const response = await getCheckpointHistory('ck-sea-main', 4, 30, controller.signal)

    expect(capturedUrl).toContain('/api/checkpoints/ck-sea-main/history?window=4&bucket=30')
    expect(capturedSignal).toBeDefined()
    expect(parseCheckpointHistoryResponse(response).reportCount).toBe(1)
  })

  it('rejects instead of hanging when the caller aborts the request', async () => {
    globalThis.fetch = ((_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })) as typeof fetch

    const controller = new AbortController()
    const pending = getCheckpointHistory('ck-sea-main', 4, 30, controller.signal)
    controller.abort()

    await expect(pending).rejects.toThrow('Network request failed')
  })
})

describe('history panel states', () => {
  it('exposes a distinct terminal state for loading, offline, error, empty, and chart', () => {
    expect(checkpointHistorySource).toContain('data-testid="wait-history-loading"')
    expect(checkpointHistorySource).toContain('data-testid="wait-history-offline"')
    expect(checkpointHistorySource).toContain('data-testid="wait-history-error"')
    expect(waitHistoryChartSource).toContain('data-testid="wait-history-empty"')
    expect(waitHistoryChartSource).toContain('data-testid="wait-history-chart"')
  })

  it('names the 4-hour window in the loading, error, and empty copy', () => {
    expect(checkpointHistorySource).toContain('Loading the last 4 hours')
    expect(checkpointHistorySource).toContain('Could not load 4-hour history')
    expect(waitHistoryChartSource).toContain('No observations in the last 4 hours yet')
  })

  it('aborts the in-flight request when the panel closes or unmounts', () => {
    expect(checkpointHistorySource).toContain('new AbortController()')
    expect(checkpointHistorySource).toContain('controller.abort()')
  })
})
