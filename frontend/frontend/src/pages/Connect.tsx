/**
 * Connect Page - Redesigned for Desktop & Mobile
 * Desktop: Two-column layout (connection left, activity right)
 * Mobile: Single column (unchanged)
 * - No popup on revisit when already connected
 * - Clear data option
 */

import { useEffect, useState, useCallback, useRef } from 'react'
import { Link } from 'react-router-dom'
import {
  CheckCircle2,
  AlertCircle,
  WifiOff,
  Loader2,
  Wifi,
  RefreshCw,
  Trash2,
  Smartphone,
  Sparkles,
  LogOut,
  Inbox,
  CheckSquare,
  MessageSquare,
  X
} from 'lucide-react'
import { API_BASE, authFetch } from '../services/api'
import { connectAuthSSE, type AuthSSEConnection } from '../services/authSSE'
import { SignalHero } from '../components/SignalHero'

// ---- QR Notification Sound ----
function playQrNotificationSound() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const playTone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0.3, ctx.currentTime + start)
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + start + dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(ctx.currentTime + start)
      osc.stop(ctx.currentTime + start + dur)
    }
    // Three ascending tones
    playTone(523, 0, 0.15)    // C5
    playTone(659, 0.18, 0.15) // E5
    playTone(784, 0.36, 0.25) // G5
    setTimeout(() => ctx.close(), 1500)
  } catch (e) {
    console.warn('Audio notification failed:', e)
  }
}

// ---- QR Scan Banner Component ----
function QrScanBanner({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div className="fixed top-0 left-0 right-0 z-[100] animate-slide-down">
      <div className="mx-auto max-w-xl mt-4 px-4">
        <div className="flex items-center gap-3 px-4 py-3 bg-[var(--bg-surface)] text-[var(--text-primary)] rounded-xl shadow-lg border border-emerald-200">
          <div className="relative shrink-0">
            <Smartphone className="w-6 h-6" />
            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-yellow-400 rounded-full animate-ping" />
            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-yellow-400 rounded-full" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold">WhatsApp QR Ready!</p>
            <p className="text-xs text-[var(--text-secondary)]">Scan the QR code below to connect</p>
          </div>
          <button
            onClick={onDismiss}
            aria-label="Dismiss WhatsApp connection notice"
            className="p-1 rounded-md hover:bg-[var(--bg-surface-soft)] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  )
}

const WAITING_TIPS = [
  "Messages are classified using AI to identify tasks automatically",
  "Your data stays private - we only analyze message content locally",
  "Keep WhatsApp open on your phone for the best experience"
]

interface WhatsAppState {
  status: 'disconnected' | 'initializing' | 'qr_ready' | 'connecting' | 'authenticating' | 'loading_chats' | 'connected' | 'error'
  qrCode: string | null
  user: { name: string; phone: string } | null
  lastUpdate: string
  error: string | null
  messagesProcessed: number
  progress: number
  progressText: string
  connectionStartTime: number | null
}

interface LogEntry {
  id: string
  timestamp: string
  type: 'info' | 'success' | 'warning' | 'error' | 'message'
  icon: string
  title: string
  details?: string
}

export default function Connect() {
  const browserDemoActive = (() => { try { return localStorage.getItem('mindline.browser-demo.active') === '1' } catch { return false } })()
  const [state, setState] = useState<WhatsAppState>({
    status: 'disconnected',
    qrCode: null,
    user: null,
    lastUpdate: new Date().toISOString(),
    error: null,
    messagesProcessed: 0,
    progress: 0,
    progressText: '',
    connectionStartTime: null
  })
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [actionLoading, setActionLoading] = useState(false)
  const actionRef = useRef(false)
  // Synchronous latch shared by every session-control/data mutation below:
  // rapid double-clicks both enter the async handlers before the
  // actionLoading state flush, racing baileys session startup or firing
  // destructive clear calls twice. confirm() calls stay BEFORE the latch so
  // a cancelled confirm never strands it.
  const [clearingData, setClearingData] = useState(false)
  const [disconnectNote, setDisconnectNote] = useState<string | null>(null)
  const [elapsedTime, setElapsedTime] = useState(0)
  const [currentTip, setCurrentTip] = useState(0)
  const [qrImageUrl, setQrImageUrl] = useState<string | null>(null)
  const logsFetchInFlight = useRef(false)
  const [serverWaking, setServerWaking] = useState(false)
  const [wakingMessage, setWakingMessage] = useState('')
  const [initialLoadMessage, setInitialLoadMessage] = useState('Checking connection status...')
  const [showQrBanner, setShowQrBanner] = useState(false)
  const sseRef = useRef<AuthSSEConnection | null>(null)
  const hasInitialized = useRef(false)
  const prevStatusRef = useRef<string>('disconnected')

  // ---- QR Notification: sound + banner + browser notification ----
  useEffect(() => {
    const prev = prevStatusRef.current
    prevStatusRef.current = state.status

    if (state.status === 'qr_ready' && prev !== 'qr_ready') {
      // Play sound
      playQrNotificationSound()
      // Show banner
      setShowQrBanner(true)
      // Auto-dismiss banner after 12s
      const t = setTimeout(() => setShowQrBanner(false), 12000)
      // Browser notification (if permitted)
      if ('Notification' in window) {
        if (Notification.permission === 'granted') {
          new Notification('WhatsApp QR Ready', {
            body: 'Open Mindline and scan the QR code to connect WhatsApp.',
            icon: '/mindline-logo.png',
          })
        } else if (Notification.permission !== 'denied') {
          Notification.requestPermission().then(p => {
            if (p === 'granted') {
              new Notification('WhatsApp QR Ready', {
                body: 'Open Mindline and scan the QR code to connect WhatsApp.',
                icon: '/mindline-logo.png',
              })
            }
          })
        }
      }
      // Flash tab title
      let flash = true
      const origTitle = document.title
      const titleInterval = setInterval(() => {
        document.title = flash ? '🔔 Scan WhatsApp QR!' : origTitle
        flash = !flash
      }, 1000)
      // Restore title when dismissed or status changes
      return () => {
        clearTimeout(t)
        clearInterval(titleInterval)
        document.title = origTitle
      }
    } else if (state.status !== 'qr_ready') {
      setShowQrBanner(false)
    }
  }, [state.status])

  const fetchStatus = useCallback(async (showLoading = true) => {
    if (showLoading) setLoading(true)

    // Update message if initial load takes too long
    let messageTimer: ReturnType<typeof setTimeout> | null = null
    if (showLoading && !hasInitialized.current) {
      messageTimer = setTimeout(() => {
        setInitialLoadMessage('Server is waking up, please wait...')
      }, 3000)
    }

    try {
      const res = await authFetch(`${API_BASE}/whatsapp/status`)
      const json = await res.json()
      if (json.success) {
        setState(prev => ({
          ...json.data,
          // Preserve messagesProcessed if the new value is 0 (prevents flicker)
          messagesProcessed: json.data.messagesProcessed || prev.messagesProcessed
        }))
      }
    } catch (err) {
      console.error('Failed to fetch status:', err)
      if (!hasInitialized.current) {
        setInitialLoadMessage('Having trouble connecting to server...')
      }
    } finally {
      if (messageTimer) clearTimeout(messageTimer)
      if (showLoading) setLoading(false)
    }
  }, [])

  // Handle QR code image loading
  useEffect(() => {
    if (state.status === 'qr_ready') {
      if (state.qrCode && state.qrCode.startsWith('data:')) {
        setQrImageUrl(state.qrCode)
      } else if (state.qrCode && state.qrCode.startsWith('http')) {
        setQrImageUrl(state.qrCode)
      } else {
        const loadQr = async () => {
          try {
            const res = await authFetch(`${API_BASE}/whatsapp/qr-image`)
            if (res.ok) {
              const blob = await res.blob()
              const url = URL.createObjectURL(blob)
              setQrImageUrl(prev => {
                if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
                return url
              })
            }
          } catch { /* best-effort background operation */ }
        }
        const loadWhenVisible = () => {
          if (!document.hidden) void loadQr()
        }
        loadWhenVisible()
        const interval = setInterval(loadWhenVisible, 55000)
        const onVisibilityChange = () => {
          if (!document.hidden) void loadQr()
        }
        document.addEventListener('visibilitychange', onVisibilityChange)
        return () => {
          clearInterval(interval)
          document.removeEventListener('visibilitychange', onVisibilityChange)
        }
      }
    } else {
      setQrImageUrl(prev => {
        if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev)
        return null
      })
    }
  }, [state.status, state.qrCode])

  const fetchLogs = useCallback(async () => {
    if (logsFetchInFlight.current) return
    logsFetchInFlight.current = true
    try {
      const res = await authFetch(`${API_BASE}/logs`)
      const json = await res.json()
      if (json.success) {
        const fetched = Array.isArray(json.data) ? json.data : []
        setLogs(prev => {
          const seen = new Set(fetched.map((log: LogEntry) => log.id))
          const realtimeOnly = prev.filter(log => !seen.has(log.id))
          return [...fetched, ...realtimeOnly]
            .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
            .slice(0, 100)
        })
      }
    } catch { /* best-effort background operation */ }
    finally { logsFetchInFlight.current = false }
  }, [])

  const clearLogs = async () => {
    try {
      await authFetch(`${API_BASE}/logs`, { method: 'DELETE' })
      setLogs([])
    } catch { /* best-effort background operation */ }
  }

  const handleConnect = async () => {
    // Browser-local demo: no connection theater. The poll loop below can
    // never succeed — there is no backend — and 30 seconds of
    // "Initializing WhatsApp..." progress copy would be a fabrication.
    if (browserDemoActive) return
    if (actionRef.current) return
    actionRef.current = true
    setActionLoading(true)
    setServerWaking(true)
    setWakingMessage('Connecting to server...')

    try {
      // Show progressive messages during server wake-up
      const wakingMessages = [
        'Connecting to server...',
        'Server is waking up, please wait...',
        'Cold start detected, hang tight...',
        'Almost there, initializing services...',
        'Just a few more seconds...',
        'Still working on it...'
      ]

      let messageIndex = 0
      const messageInterval = setInterval(() => {
        messageIndex = (messageIndex + 1) % wakingMessages.length
        setWakingMessage(wakingMessages[messageIndex])
      }, 4000)

      // Retry health check up to 3 times with increasing timeouts
      let serverReady = false
      let attempts = 0
      const maxAttempts = 3

      while (!serverReady && attempts < maxAttempts) {
        attempts++
        const timeout = 20000 * attempts // 20s, 40s, 60s
        const controller = new AbortController()
        const timeoutId = setTimeout(() => controller.abort(), timeout)

        try {
          const response = await authFetch(`${API_BASE}/health`, {
            signal: controller.signal,
            cache: 'no-store'
          })
          clearTimeout(timeoutId)

          if (response.ok) {
            serverReady = true
          } else {
            // Server responded but with error - wait and retry
            await new Promise(resolve => setTimeout(resolve, 3000))
          }
        } catch {
          clearTimeout(timeoutId)
          if (attempts < maxAttempts) {
            // Wait before retrying
            setWakingMessage(`Retrying connection (attempt ${attempts + 1}/${maxAttempts})...`)
            await new Promise(resolve => setTimeout(resolve, 5000))
          }
        }
      }

      clearInterval(messageInterval)

      if (!serverReady) {
        setWakingMessage('Server is slow, but trying anyway...')
        await new Promise(resolve => setTimeout(resolve, 1000))
      } else {
        setWakingMessage('Server ready! Starting WhatsApp...')
        await new Promise(resolve => setTimeout(resolve, 500))
      }

      // Now start WhatsApp connection - but keep serverWaking true
      // until we get a meaningful status update
      setWakingMessage('Initializing WhatsApp connection...')

      await authFetch(`${API_BASE}/whatsapp/start`, { method: 'POST' })

      // Poll for status until we get something other than 'disconnected'
      let statusAttempts = 0
      const maxStatusAttempts = 15 // Try for up to 30 seconds

      while (statusAttempts < maxStatusAttempts) {
        statusAttempts++

        try {
          const res = await authFetch(`${API_BASE}/whatsapp/status`)
          const json = await res.json()

          if (json.success && json.data) {
            const status = json.data.status

            // If we got a real status (not disconnected), update state and exit
            if (status !== 'disconnected') {
              setState(prev => ({
                ...json.data,
                messagesProcessed: json.data.messagesProcessed || prev.messagesProcessed
              }))
              setServerWaking(false)
              setActionLoading(false)
              return // Success! Exit the function
            }
          }
        } catch {
          // Ignore fetch errors during polling
        }

        // Wait before next poll
        setWakingMessage(`Waiting for WhatsApp to start... (${statusAttempts}/${maxStatusAttempts})`)
        await new Promise(resolve => setTimeout(resolve, 2000))
      }

      // If we got here, we timed out waiting for status
      // Keep checking - the backend might still be starting
      setWakingMessage('WhatsApp is still initializing...')
      await fetchStatus()

      // If still disconnected after all that, show a message but keep UI stable
      if (state.status === 'disconnected') {
        setWakingMessage('Connection is taking longer than usual. Please wait or try again.')
        // Keep serverWaking true for a bit longer
        await new Promise(resolve => setTimeout(resolve, 3000))
      }

    } catch (err) {
      console.error('Connection error:', err)
      setWakingMessage('Connection failed. Please try again.')
      // Don't immediately reset - give user time to see the error
      await new Promise(resolve => setTimeout(resolve, 2000))
    } finally {
      setServerWaking(false)
      setActionLoading(false)
      actionRef.current = false
    }
  }

  const handleDisconnect = async () => {
    if (actionRef.current) return
    actionRef.current = true
    setActionLoading(true)
    setDisconnectNote(null)
    try {
      await authFetch(`${API_BASE}/whatsapp/stop`, { method: 'POST' })
      await fetchStatus()
      // Demo mode auto-reconnects instantly, so the user previously clicked
      // Disconnect and got literally zero feedback — a silent no-op (surfaced
      // by the browser verification lane). Re-check the status ourselves and
      // say honestly what happened when the connection comes straight back.
      const res = await authFetch(`${API_BASE}/whatsapp/status`)
      if (res.ok) {
        const json = await res.json()
        const status = json?.data?.status ?? json?.status
        if (status === 'connected') {
          setDisconnectNote('Demo mode reconnects automatically — disconnect is unavailable in the demo.')
          setTimeout(() => setDisconnectNote(null), 6000)
        }
      }
    } catch { /* best-effort background operation */ } finally {
      setActionLoading(false)
      actionRef.current = false
    }
  }

  const handleLogout = async () => {
    if (!confirm('This will unlink WhatsApp and clear the stored session on this device. Continue?')) return
    if (actionRef.current) return
    actionRef.current = true
    setActionLoading(true)
    try {
      await authFetch(`${API_BASE}/whatsapp/logout`, { method: 'POST' })
      await fetchStatus()
    } catch { /* best-effort background operation */ } finally {
      setActionLoading(false)
      actionRef.current = false
    }
  }

  const handleClearData = async () => {
    if (!confirm('Clear all messages and tasks? This cannot be undone.')) return
    if (actionRef.current) return
    actionRef.current = true
    setClearingData(true)
    try {
      await Promise.all([
        authFetch(`${API_BASE}/logs`, { method: 'DELETE' }),
        authFetch(`${API_BASE}/messages/clear`, { method: 'DELETE' }),
        authFetch(`${API_BASE}/actions/clear`, { method: 'DELETE' })
      ])
      setLogs([])
      alert('All data cleared successfully!')
    } catch (err) {
      console.error('Failed to clear data:', err)
    } finally {
      setClearingData(false)
      actionRef.current = false
    }
  }

  const handleCancel = async () => {
    if (actionRef.current) return
    actionRef.current = true
    setActionLoading(true)
    try {
      await authFetch(`${API_BASE}/whatsapp/stop`, { method: 'POST' })
      await fetchStatus()
    } catch { /* best-effort background operation */ } finally {
      setActionLoading(false)
      actionRef.current = false
    }
  }

  // Elapsed time timer
  useEffect(() => {
    if (state.connectionStartTime && state.status !== 'connected' && state.status !== 'disconnected' && state.status !== 'error') {
      const interval = setInterval(() => {
        setElapsedTime(Math.floor((Date.now() - state.connectionStartTime!) / 1000))
      }, 1000)
      return () => clearInterval(interval)
    } else {
      setElapsedTime(0)
    }
  }, [state.connectionStartTime, state.status])

  // Rotate tips
  useEffect(() => {
    if (state.status === 'initializing' || state.status === 'qr_ready' || state.status === 'loading_chats') {
      const interval = setInterval(() => {
        setCurrentTip(prev => (prev + 1) % WAITING_TIPS.length)
      }, 5000)
      return () => clearInterval(interval)
    }
  }, [state.status])

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
  }

  // Initial load - only once
  useEffect(() => {
    if (!hasInitialized.current) {
      hasInitialized.current = true
      fetchStatus()
    }
  }, [fetchStatus])

  // SSE with auto-reconnect
  const connectSSE = useCallback(() => {
    if (sseRef.current) sseRef.current.close()

    sseRef.current = connectAuthSSE(`${API_BASE}/whatsapp/events`, (_eventName, eventData) => {
      try {
        const data = JSON.parse(eventData)
        setState(prev => ({
          ...data,
          messagesProcessed: data.messagesProcessed || prev.messagesProcessed
        }))
      } catch { /* best-effort background operation */ }
    }, { retryMs: 2000 })
  }, [])

  useEffect(() => {
    connectSSE()
    return () => {
      if (sseRef.current) sseRef.current.close()
    }
  }, [connectSSE])

  // Activity entries already have a server push channel. The connected frame
  // is the reconciliation point because entries emitted while a stream was
  // disconnected are not replayed; after that, pushed entries are deduped and
  // prepended without turning an idle visible tab into a REST polling loop.
  useEffect(() => {
    let stream: AuthSSEConnection | null = null
    const openStream = () => {
      if (stream || document.hidden) return
      stream = connectAuthSSE(`${API_BASE}/logs/stream`, (_eventName, eventData) => {
        try {
          const data = JSON.parse(eventData)
          if (data?.type === 'connected') {
            void fetchLogs()
            return
          }
          if (typeof data?.id === 'string' && typeof data?.timestamp === 'string') {
            setLogs(prev => prev.some(log => log.id === data.id) ? prev : [data, ...prev].slice(0, 100))
          }
        } catch { /* best-effort realtime update */ }
      }, { retryMs: 3000 })
    }
    const closeStream = () => {
      stream?.close()
      stream = null
    }
    const onVisibilityChange = () => {
      if (document.hidden) closeStream()
      else openStream()
    }

    openStream()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      closeStream()
    }
  }, [fetchLogs])

  if (loading && !hasInitialized.current) {
    return (
      <div className="flex flex-col items-center justify-center h-[60vh]">
        <div className="w-16 h-16 mb-4 rounded-2xl bg-gradient-to-br from-blue-100 to-indigo-100 flex items-center justify-center shadow-soft">
          <Loader2 className="w-7 h-7 text-indigo-600 animate-spin" />
        </div>
        <h2 className="text-base font-medium text-[var(--text-primary)] mb-2">Loading</h2>
        <p className="text-sm text-[var(--text-secondary)] mb-3">{initialLoadMessage}</p>
        <p className="text-xs text-[var(--text-muted)]">This may take a moment if server is waking up</p>
      </div>
    )
  }

  // Connection Card Content
  const ConnectionContent = () => (
    <>
      {/* Server Waking Up State */}
      {serverWaking && state.status === 'disconnected' && (
        <div className="text-center py-8">
          <div className="w-16 h-16 mx-auto mb-5 rounded-2xl bg-gradient-to-br from-amber-100 to-orange-100 flex items-center justify-center shadow-soft">
            <div className="relative">
              <Loader2 className="w-7 h-7 text-amber-800 animate-spin" />
            </div>
          </div>
          <h2 className="text-lg font-semibold text-[var(--text-primary)] mb-2">Starting Server</h2>
          <p className="text-sm text-[var(--text-secondary)] mb-4 max-w-xs mx-auto">
            {wakingMessage || 'Connecting to server...'}
          </p>

          {/* Progress dots animation */}
          <div className="flex justify-center gap-1.5 mb-5">
            <span className="w-2 h-2 bg-amber-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }}></span>
            <span className="w-2 h-2 bg-amber-500 rounded-full animate-bounce" style={{ animationDelay: '150ms' }}></span>
            <span className="w-2 h-2 bg-amber-600 rounded-full animate-bounce" style={{ animationDelay: '300ms' }}></span>
          </div>

          <div className="bg-amber-50/80 border border-amber-200/50 rounded-lg px-4 py-3 max-w-xs mx-auto">
            <p className="text-xs text-amber-700">
              <span className="font-medium">⏱️ First connection?</span>
              <br />
              The server may take 10-30 seconds to wake up. Please wait...
            </p>
          </div>
        </div>
      )}

      {/* Disconnected State */}
      {state.status === 'disconnected' && !serverWaking && (
        <div className="text-center py-8">
          <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-[var(--bg-surface-soft)] flex items-center justify-center">
            <WifiOff className="w-6 h-6 text-[var(--text-muted)]" />
          </div>
          <h2 className="text-base font-medium text-[var(--text-primary)] mb-1">Connect WhatsApp</h2>
          <p className="text-xs text-[var(--text-secondary)] mb-5">Link your account to extract tasks</p>
          {browserDemoActive && (
            <p className="text-xs text-amber-700 dark:text-amber-400 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2 mb-4 max-w-xs mx-auto">
              Connection controls need the live backend — they are not part of the browser-local demo. The inbox, tasks, digest and chat show what captured data looks like.
            </p>
          )}
          <button
            onClick={handleConnect}
            disabled={actionLoading || serverWaking || browserDemoActive}
            className="btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wifi className="w-4 h-4" />}
            {actionLoading ? 'Connecting...' : 'Connect'}
          </button>

          {!browserDemoActive && (
            <p className="text-[10px] text-[var(--text-muted)] mt-3 px-8">
              ⚡ First load may take a moment if server is sleeping
            </p>
          )}
        </div>
      )}

      {/* Initializing State */}
      {state.status === 'initializing' && (
        <div className="text-center py-8">
          <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-[var(--accent-light)] flex items-center justify-center">
            <Loader2 className="w-6 h-6 text-[var(--accent-primary)] animate-spin" />
          </div>
          <h2 className="text-base font-medium text-[var(--text-primary)] mb-2">Initializing...</h2>
          <p className="text-sm text-[var(--text-secondary)] mb-4">{state.progressText || 'Starting connection'}</p>
          {elapsedTime > 0 && <p className="text-xs text-[var(--text-muted)] font-mono">{formatTime(elapsedTime)}</p>}
          <button onClick={handleCancel} className="mt-4 text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)]">Cancel</button>
        </div>
      )}

      {/* QR Code Ready State */}
      {state.status === 'qr_ready' && (
        <div className="text-center py-4">
          <div className="flex items-center justify-center gap-2 mb-4">
            <Smartphone className="w-4 h-4 text-[var(--accent-primary)]" />
            <p className="text-sm font-medium text-[var(--text-primary)]">Scan with WhatsApp</p>
          </div>

          <div className="inline-block p-4 bg-white rounded-xl shadow-soft border border-[var(--border-subtle)] mb-4">
            {qrImageUrl ? (
              <img
                src={qrImageUrl}
                alt="WhatsApp QR Code"
                className="w-48 h-48 object-contain"
                style={{ imageRendering: 'pixelated', filter: 'grayscale(100%) contrast(1.2)' }}
              />
            ) : (
              <div className="w-48 h-48 flex items-center justify-center bg-[var(--bg-surface-soft)] rounded-lg">
                <Loader2 className="w-8 h-8 text-[var(--text-muted)] animate-spin" />
              </div>
            )}
          </div>

          <div className="text-xs text-[var(--text-secondary)] mb-4 space-y-1">
            <p>1. Open WhatsApp on your phone</p>
            <p>2. Go to Settings → Linked Devices</p>
            <p>3. Tap "Link a Device" and scan</p>
          </div>

          <div className="flex items-center justify-center gap-2 text-xs text-[var(--text-muted)] mb-3">
            <RefreshCw className="w-3 h-3 animate-spin" />
            <span>Waiting for scan...</span>
            {elapsedTime > 0 && <span className="font-mono">({formatTime(elapsedTime)})</span>}
          </div>

          <p className="text-[10px] text-[var(--text-muted)] mb-3 px-4 italic">{WAITING_TIPS[currentTip]}</p>

          <button onClick={handleCancel} disabled={actionLoading} className="text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)]">Cancel</button>
        </div>
      )}

      {/* Authenticating State */}
      {state.status === 'authenticating' && (
        <div className="text-center py-8">
          <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-emerald-50 flex items-center justify-center">
            <CheckCircle2 className="w-8 h-8 text-emerald-700 animate-pulse" />
          </div>
          <h2 className="text-lg font-medium text-[var(--text-primary)] mb-2">QR Scanned!</h2>
          <p className="text-sm text-[var(--text-secondary)]">{state.progressText || 'Authenticating...'}</p>
        </div>
      )}

      {/* Loading Chats State */}
      {state.status === 'loading_chats' && (
        <div className="text-center py-6">
          <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-[var(--accent-light)] flex items-center justify-center">
            <Sparkles className="w-8 h-8 text-[var(--accent-primary)] animate-pulse" />
          </div>
          <h2 className="text-lg font-medium text-[var(--text-primary)] mb-2">Syncing Chats</h2>
          <p className="text-sm text-[var(--text-secondary)] mb-4">{state.progressText || 'Loading your messages...'}</p>

          <div className="max-w-xs mx-auto mb-4">
            <div className="h-2 bg-[var(--bg-surface-soft)] rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[var(--accent-primary)] to-emerald-500 transition-all duration-500 rounded-full"
                style={{ width: `${Math.max(state.progress, 5)}%` }}
              />
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-2 font-mono">{state.progress}% complete</p>
          </div>

          {elapsedTime > 0 && <p className="text-xs text-[var(--text-muted)] font-mono">{formatTime(elapsedTime)}</p>}
        </div>
      )}

      {/* Connecting State */}
      {state.status === 'connecting' && (
        <div className="text-center py-8">
          <Loader2 className="w-8 h-8 text-[var(--text-muted)] animate-spin mx-auto mb-4" />
          <h2 className="text-lg font-medium text-[var(--text-primary)] mb-2">Connecting...</h2>
          <p className="text-sm text-[var(--text-secondary)]">Establishing secure connection</p>
        </div>
      )}

      {/* Connected State */}
      {state.status === 'connected' && (
        <div>
          <div className="flex items-center gap-3 mb-6 p-4 bg-emerald-50/50 border border-emerald-100 rounded-xl">
            <div className="w-10 h-10 rounded-full bg-emerald-100 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-700" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Connected</h2>
              <p className="text-xs text-[var(--text-secondary)] truncate">Monitoring messages</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 mb-6">
            <div className="col-span-2 p-3 rounded-lg bg-[var(--bg-surface-soft)]/50 border border-[var(--border-subtle)]">
              <p className="text-[10px] text-[var(--text-muted)] mb-0.5">Account</p>
              <p className="text-sm font-medium text-[var(--text-primary)] truncate">{state.user?.phone || 'Unknown'}</p>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-surface-soft)]/50 border border-[var(--border-subtle)]">
              <p className="text-[10px] text-[var(--text-muted)] mb-0.5">Processed</p>
              <p className="text-lg font-semibold text-[var(--text-primary)]">{state.messagesProcessed.toLocaleString()}</p>
            </div>
            <div className="p-3 rounded-lg bg-[var(--bg-surface-soft)]/50 border border-[var(--border-subtle)]">
              <p className="text-[10px] text-[var(--text-muted)] mb-0.5">Status</p>
              <div className="flex items-center gap-1.5">
                <span className="inline-flex h-2 w-2 rounded-full bg-emerald-600" aria-hidden="true"></span>
                <p className="text-sm font-medium text-[var(--text-primary)]">Active</p>
              </div>
            </div>
          </div>

          <div className="mb-5 flex flex-wrap items-center gap-2">
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 py-2 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] transition-colors"
            >
              <Inbox className="w-3.5 h-3.5" />
              Open inbox
            </Link>
            <button
              onClick={handleDisconnect}
              disabled={actionLoading}
              className="btn-secondary text-xs flex items-center gap-1.5"
            >
              <WifiOff className="w-3.5 h-3.5" />
              Disconnect
            </button>
            {disconnectNote && (
              <p className="w-full text-[11px] text-[var(--text-muted)]">{disconnectNote}</p>
            )}
          </div>

          <div className="mb-5 rounded-xl border border-emerald-200/70 bg-emerald-50/45 p-3">
            <p className="text-[11px] font-semibold text-emerald-800 mb-2">Passive-read proof</p>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <p className="text-[10px] text-[var(--text-muted)]">Read receipts</p>
                <p className="text-xs font-semibold text-emerald-800">Not sent</p>
              </div>
              <div>
                <p className="text-[10px] text-[var(--text-muted)]">Presence</p>
                <p className="text-xs font-semibold text-emerald-800">Passive</p>
              </div>
              <div>
                <p className="text-[10px] text-[var(--text-muted)]">Phone unread</p>
                <p className="text-xs font-semibold text-emerald-800">Preserved</p>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-dashed border-[var(--border-subtle)]">
            <p className="text-[11px] text-[var(--text-muted)] mb-3">Data and session actions are confirmed before anything is removed.</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleClearData}
                disabled={clearingData}
                className="text-xs text-amber-700 hover:text-amber-800 hover:bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 font-medium flex items-center gap-1.5 transition-colors"
              >
                {clearingData ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                Clear data
              </button>
              <button
                onClick={handleLogout}
                disabled={actionLoading}
                className="text-xs text-red-600 hover:text-red-700 hover:bg-red-50 border border-red-100 rounded-lg px-3 py-2 font-medium flex items-center gap-1.5 transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Unlink WhatsApp
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Error State */}
      {state.status === 'error' && (
        <div className="text-center py-8">
          <div className="w-16 h-16 mx-auto mb-6 rounded-full bg-red-50 flex items-center justify-center">
            <AlertCircle className="w-8 h-8 text-red-600" />
          </div>
          <h2 className="text-lg font-medium text-[var(--text-primary)] mb-2">Connection Failed</h2>
          <p className="text-sm text-[var(--text-secondary)] mb-6 max-w-sm mx-auto">{state.error || 'An error occurred'}</p>
          <button onClick={handleConnect} disabled={actionLoading} className="btn-primary inline-flex items-center gap-2">
            {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
            Try Again
          </button>
        </div>
      )}
    </>
  )

  const activityIconFor = (title: string) => {
    const lower = title.toLowerCase()
    if (lower.includes('whatsapp') || lower.includes('frontend') || lower.includes('server')) {
      return { Icon: Smartphone, className: 'bg-emerald-50 text-emerald-700' }
    }
    if (lower.includes('classifier') || lower.includes('ml') || lower.includes('ai')) {
      return { Icon: Sparkles, className: 'bg-violet-50 text-violet-600' }
    }
    if (lower.includes('dataset') || lower.includes('demo')) {
      return { Icon: CheckSquare, className: 'bg-blue-50 text-blue-600' }
    }
    return { Icon: MessageSquare, className: 'bg-[var(--bg-surface-soft)] text-[var(--text-muted)]' }
  }

  // Activity Log Component
  const ActivityLog = () => (
    <div className="soft-card overflow-hidden h-full flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-soft)]/30">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-medium text-[var(--text-primary)]">Activity</h2>
          <span className="text-xs text-[var(--text-muted)] bg-[var(--bg-surface-soft)] px-1.5 py-0.5 rounded-md">{logs.length}</span>
        </div>
        <div className="flex items-center gap-1">
          <button onClick={fetchLogs} aria-label="Refresh activity" className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-md">
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button onClick={clearLogs} aria-label="Clear activity" className="p-1.5 text-[var(--text-muted)] hover:text-red-600 rounded-md">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto bg-[var(--bg-surface)]">
        {logs.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-sm text-[var(--text-muted)]">No activity yet</p>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)]">
            {logs.slice(0, 30).map((log) => (
              <div key={log.id} className="flex items-center gap-2 px-4 py-2.5">
                {(() => {
                  const { Icon, className } = activityIconFor(log.title)
                  return (
                    <span className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${className}`} aria-hidden="true">
                      <Icon className="w-3 h-3" />
                    </span>
                  )
                })()}
                <p className="text-sm text-[var(--text-primary)] truncate flex-1">{log.title}</p>
                <span className="text-[10px] text-[var(--text-muted)] shrink-0 font-mono">
                  {new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )

  // Recent Messages Preview
  const RecentMessages = () => {
    const [recentMsgs, setRecentMsgs] = useState<any[]>([])
    const [loadingMsgs, setLoadingMsgs] = useState(true)

    useEffect(() => {
      const fetchRecent = async () => {
        try {
          const res = await authFetch(`${API_BASE}/messages?limit=5`)
          const json = await res.json()
          if (json.success) {
            setRecentMsgs(json.data || [])
          }
        } catch (err) {
          console.error('Failed to fetch recent messages:', err)
        } finally {
          setLoadingMsgs(false)
        }
      }
      fetchRecent()
    }, [state.status])

    if (loadingMsgs) {
      return (
        <div className="soft-card p-4 bg-[var(--bg-surface)]">
          <h3 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider mb-3">Recent Messages</h3>
          <div className="flex items-center justify-center py-6">
            <Loader2 className="w-5 h-5 text-[var(--text-muted)] animate-spin" />
          </div>
        </div>
      )
    }

    if (recentMsgs.length === 0) {
      return (
        <div className="soft-card p-4 bg-[var(--bg-surface)]">
          <h3 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider mb-3">Recent Messages</h3>
          <div className="text-center py-6">
            <MessageSquare className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2 opacity-50" />
            <p className="text-sm text-[var(--text-muted)]">No messages yet</p>
            <p className="text-xs text-[var(--text-muted)] mt-1">Connect WhatsApp to start</p>
          </div>
        </div>
      )
    }

    return (
      <div className="soft-card p-4 bg-[var(--bg-surface)]">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">Recent Messages</h3>
          <Link to="/dashboard" className="text-xs text-[var(--accent-primary)] hover:underline">View all</Link>
        </div>
        <div className="space-y-2">
          {recentMsgs.slice(0, 4).map((msg, idx) => (
            <div key={msg.id || idx} className="flex items-start gap-3 p-2 rounded-lg hover:bg-[var(--bg-surface-soft)] transition-colors">
              <div className="w-8 h-8 rounded-full bg-[var(--bg-surface-soft)] flex items-center justify-center shrink-0">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  {(msg.sender || 'U').charAt(0).toUpperCase()}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-[var(--text-primary)] truncate">{msg.sender || 'Unknown'}</p>
                  <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                    {msg.timestamp ? new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] truncate">{msg.content || 'No content'}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="h-full flex flex-col bg-[var(--bg-primary)]">
      {/* QR Scan notification banner */}
      {showQrBanner && <QrScanBanner onDismiss={() => setShowQrBanner(false)} />}

      {/* Desktop Layout - Two columns */}
      <div className="hidden lg:flex flex-1 flex-col gap-5 p-6 max-w-7xl mx-auto w-full">
        <SignalHero
          eyebrow="WhatsApp connection"
          title="Connect WhatsApp without marking chats as read."
          description="Mindline can process incoming messages for tasks while preserving unread state on your phone."
          accent="green"
        />
        <div className="flex flex-1 gap-6 min-h-0">
          {/* Left: Connection + Quick Links + Recent Messages */}
          <div className="w-[420px] shrink-0 space-y-4 overflow-y-auto pb-4">
            <div className="soft-card p-6 bg-[var(--bg-surface)]">
              <ConnectionContent />
            </div>
            {state.status === 'connected' && <RecentMessages />}
          </div>

          {/* Right: Activity Log - takes remaining space */}
          <div className="flex-1 min-w-0 min-h-[calc(100vh-270px)]">
            <ActivityLog />
          </div>
        </div>
      </div>

      {/* Mobile Layout - Single column (unchanged) */}
      <div className="lg:hidden flex-1 overflow-y-auto px-4 py-4">
        <div className="w-full max-w-md mx-auto">
          <SignalHero
            eyebrow="WhatsApp connection"
            title="Connect WhatsApp without marking chats as read."
            description="Process messages for tasks while preserving unread state on your phone."
            accent="green"
          />
          <div className="soft-card p-6 bg-[var(--bg-surface)]">
            <ConnectionContent />
          </div>

          <div className="mt-4 h-[400px]">
            <ActivityLog />
          </div>
        </div>
      </div>
    </div>
  )
}
