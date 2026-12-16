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
        if (!cancelled) setState(res.ok ? 'up' : 'down')
      } catch {
        if (!cancelled) setState('down')
      }
    }
    probe()

    return () => {
      cancelled = true
      clearTimeout(slowTimer)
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
