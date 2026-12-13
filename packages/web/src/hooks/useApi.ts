import { useState, useEffect, useCallback, useRef } from 'react'
import { apiFetch, ApiError, RequestTimeoutError } from '../api/client'

interface ApiState<T> {
  data: T | null
  loading: boolean
  error: string | null
  isRevalidating: boolean
  status: number | null
  errorDetail: string | null
}

interface UseApiOptions {
  debounce?: number
  autoFetch?: boolean
}

/**
 * useApi — generic API fetch hook with loading, error, and abort support.
 * Usage: const { data, loading, error } = useApi<AirportResult[]>(`/api/airports/search?q=${query}`, [query]);
 */
export function useApi<T>(
  url: string | null,
  deps: Array<unknown> = [],
  options: UseApiOptions = {}
): ApiState<T> & { refetch: () => void } {
  const { autoFetch = true } = options
  const [state, setState] = useState<ApiState<T>>({
    data: null,
    loading: false,
    error: null,
    isRevalidating: false,
    status: null,
    errorDetail: null,
  })

  const abortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  const fetchData = useCallback(async () => {
    if (!url) return

    // Abort any in-flight request
    if (abortRef.current) {
      abortRef.current.abort()
    }
    const controller = new AbortController()
    abortRef.current = controller

    // If we already have data, treat this as a background revalidation
    // instead of a fresh load (stale-while-revalidate pattern)
    setState((prev) => {
      const hasData = prev.data !== null
      return {
        ...prev,
        loading: !hasData,
        isRevalidating: hasData,
        error: null,
        status: null,
        errorDetail: null,
      }
    })

    try {
      const token = localStorage.getItem('flyby_token')
      const headers: Record<string, string> = {}
      if (token) headers['Authorization'] = `Bearer ${token}`

      const result = await apiFetch<T>(url, {
        signal: controller.signal,
        headers,
      })

      // Unwrap the API's { data: ... } envelope when present
      const payload =
        result && typeof result === 'object' && 'data' in result
          ? (result as { data: T }).data
          : result

      if (!mountedRef.current) return
      setState({
        data: payload,
        loading: false,
        isRevalidating: false,
        error: null,
        status: 200,
        errorDetail: null,
      })
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        return // Ignore aborts
      }
      if (!mountedRef.current) return

      let errorMessage = 'Network error'
      let status: number | null = null
      let errorDetail: string | null = null

      if (err instanceof ApiError) {
        errorMessage = `HTTP ${err.status}: ${err.body && typeof err.body === 'object' && 'error' in err.body ? (err.body as { error: string }).error : err.body}`
        status = err.status
        errorDetail = typeof err.body === 'string' ? err.body : null
      } else if (err instanceof RequestTimeoutError) {
        errorMessage = `Request timed out after ${err.timeoutMs} ms`
      } else if (err instanceof Error) {
        errorMessage = err.message
      }

      setState((prev) => ({
        data: prev.data,
        loading: false,
        isRevalidating: false,
        error: errorMessage,
        status,
        errorDetail,
      }))
    }
  }, [url])

  useEffect(() => {
    mountedRef.current = true
    if (!autoFetch || !url) return
    void fetchData()
    return () => {
      mountedRef.current = false
      if (abortRef.current) {
        abortRef.current.abort()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { ...state, refetch: fetchData }
}
