import { useEffect, useState } from 'react'
import { API_BASE } from '../services/api'

type BackendState = 'unknown' | 'slow' | 'down' | 'up'

/**
 * The backend runs on a free tier that cold-starts for 30-60s and may be
 * redeploying. Probe /health once on mount: if it answers slowly or not at
 * all, tell the user what is happening instead of letting every page look
 * broken with empty spinners.
 */
export default function BackendStatusBanner() {
  const [state, setState] = useState<BackendState>('unknown')
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    let cancelled = false
    const slowTimer = setTimeout(() => {
      if (!cancelled) setState((s) => (s === 'unknown' ? 'slow' : s))
    }, 6000)

    const probe = async () => {
      try {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 45000)
        const res = await fetch(`${API_BASE}/health`, { signal: controller.signal })
        clearTimeout(timeout)
        if (cancelled) return
        if (!res.ok) {
          setState('down')
          return
        }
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
            return
          }
        } catch {
          // Non-JSON health body — the plain status is all we have.
        }
        setState('up')
      } catch {
        if (!cancelled) setState('down')
      }
    }
    probe()

    // While degraded, re-probe so the banner clears itself when the service
    // recovers instead of pinning a stale warning until reload.
    const interval = setInterval(() => {
      probe()
    }, 30000)

    return () => {
      cancelled = true
      clearTimeout(slowTimer)
      clearInterval(interval)
    }
  }, [])

  if (dismissed || state === 'unknown' || state === 'up') return null

  return (
    <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 flex items-center justify-center gap-3 text-sm text-amber-900">
      {state === 'slow' ? (
        <span>The server is waking up — first load can take up to a minute. Data will appear on its own.</span>
      ) : (
        <span>The server is temporarily unavailable. Your data is safe — please try again in a few minutes.</span>
      )}
      <button
        onClick={() => setDismissed(true)}
        className="text-amber-700 hover:text-amber-900 font-medium px-1"
        aria-label="Dismiss"
      >
        ✕
      </button>
    </div>
  )
}
