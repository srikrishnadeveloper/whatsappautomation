import { useEffect, useRef, useState } from 'react'
import { API_BASE } from '../services/api'

type BackendState = 'unknown' | 'slow' | 'down' | 'up'

const RETRY_DELAYS_MS = [15_000, 30_000, 60_000]

/**
 * The backend runs on a free tier that cold-starts for 30-60s and may be
 * redeploying. Probe /health once on mount: if it answers slowly or not at
 * all, tell the user what is happening instead of letting every page look
 * broken with empty spinners.
 *
 * Recovery checks are bounded and non-overlapping. An always-on interval from
 * every open tab is not product value — it turns visitors into a keep-alive
 * system for the finite free-tier instance-hour budget.
 */
export default function BackendStatusBanner() {
  const [state, setState] = useState<BackendState>('unknown')
  const [dismissed, setDismissed] = useState(false)
  const [exhausted, setExhausted] = useState(false)
  const [manualChecking, setManualChecking] = useState(false)
  const dismissedRef = useRef(false)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const attemptsRef = useRef(0)
  const probeRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    // Browser-local demo: nothing here depends on a network backend, so the
    // cold-start banner would be a fabrication — there is no server to wake
    // up and no data arriving "on its own". Skip the whole probe lifecycle,
    // including the slow-timer, not just the fetch.
    try {
      if (localStorage.getItem('mindline.browser-demo.active') === '1') return
    } catch {}

    let cancelled = false
    let probeInFlight = false

    const slowTimer = setTimeout(() => {
      if (!cancelled) setState((s) => (s === 'unknown' ? 'slow' : s))
    }, 6000)

    const clearScheduledRetry = () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }

    const probe = async () => {
      if (cancelled || probeInFlight || dismissedRef.current) return
      // Browser-local demo: the product is running entirely off fixture data
      // — there is no backend dependency to warn about, and probing one
      // would only hit a suspended or meaningless host.
      try {
        if (localStorage.getItem('mindline.browser-demo.active') === '1') return
      } catch {}
      probeInFlight = true
      let recovered = false

      try {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 45000)
        const res = await fetch(`${API_BASE}/health`, { signal: controller.signal })
        clearTimeout(timeout)
        if (cancelled) return
        if (!res.ok) {
          setState('down')
        } else {
          // A 200 health response can still report degraded dependencies —
          // production ran for weeks with supabase "not configured", meaning
          // every authenticated feature failed while the app looked merely
          // empty. Treat that as down so users get an honest explanation.
          try {
            const body = await res.clone().json()
            const supabaseState = body?.services?.supabase
            const demoMode = body?.demoMode === true
            if (!demoMode && supabaseState && supabaseState !== 'ok' && supabaseState !== 'configured') {
              setState('down')
            } else {
              recovered = true
              setState('up')
            }
          } catch {
            // Non-JSON health body — the plain status is all we have.
            recovered = true
            setState('up')
          }
        }
      } catch {
        if (!cancelled) setState('down')
      } finally {
        probeInFlight = false
      }

      if (cancelled || recovered || dismissedRef.current) return
      if (attemptsRef.current < RETRY_DELAYS_MS.length) {
        const delay = RETRY_DELAYS_MS[attemptsRef.current]
        attemptsRef.current += 1
        clearScheduledRetry()
        retryTimerRef.current = setTimeout(() => {
          retryTimerRef.current = null
          void probe()
        }, delay)
      } else {
        setExhausted(true)
      }
    }

    probeRef.current = probe
    void probe()

    return () => {
      cancelled = true
      clearTimeout(slowTimer)
      clearScheduledRetry()
    }
  }, [])

  const dismiss = () => {
    dismissedRef.current = true
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
    retryTimerRef.current = null
    setDismissed(true)
  }

  const retryNow = () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
    retryTimerRef.current = null
    attemptsRef.current = 0
    setExhausted(false)
    setManualChecking(true)
    void probeRef.current().finally(() => setManualChecking(false))
  }

  if (dismissed || state === 'unknown' || state === 'up') return null

  return (
    <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 flex items-center justify-center gap-3 text-sm text-amber-900">
      {state === 'slow' ? (
        <span>The server is waking up — first load can take up to a minute. Data will appear on its own.</span>
      ) : (
        <span>
          The server is temporarily unavailable. Your data is safe.
          {exhausted ? ' Automatic checks are paused.' : ' Checking again shortly.'}
        </span>
      )}
      {state === 'down' && exhausted && (
        <button
          type="button"
          onClick={retryNow}
          disabled={manualChecking}
          className="font-medium text-amber-800 hover:text-amber-950 underline underline-offset-2 disabled:opacity-60"
        >
          {manualChecking ? 'Retrying…' : 'Retry now'}
        </button>
      )}
      <button
        type="button"
        onClick={dismiss}
        className="text-amber-700 hover:text-amber-900 font-medium px-1"
        aria-label="Dismiss"
      >
        ✕
      </button>
    </div>
  )
}
