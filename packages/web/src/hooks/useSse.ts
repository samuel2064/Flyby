// useSse — Server-Sent Events hook for real-time updates.
// Returns connection status and latest data from an SSE endpoint.
import { useState, useEffect, useCallback } from 'react'

interface SseState<T> {
  data: T | null
  status: 'open' | 'error' | 'closed' | 'connecting'
  error: Error | null
}

export function useSse<T>(url: string | null): SseState<T> {
  const [data, setData] = useState<T | null>(null)
  const [status, setStatus] = useState<'open' | 'error' | 'closed' | 'connecting'>('closed')
  const [error, setError] = useState<Error | null>(null)

  const connect = useCallback(() => {
    if (!url) {
      setStatus('closed')
      return
    }
    setStatus('connecting')
    try {
      const evtSource = new EventSource(url)
      evtSource.onopen = () => {
        setStatus('open')
        setError(null)
      }
      evtSource.onmessage = (event) => {
        try {
          setData(JSON.parse(event.data))
        } catch {
          setData(event.data as unknown as T)
        }
      }
      evtSource.onerror = (err) => {
        setStatus('error')
        setError(err as unknown as Error)
        evtSource.close()
      }
      return () => evtSource.close()
    } catch (err) {
      setStatus('error')
      setError(err as Error)
    }
  }, [url])

  useEffect(() => {
    const cleanup = connect()
    return cleanup
  }, [connect])

  return { data, status, error }
}
