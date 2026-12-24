import { useEffect, useState, useCallback, useRef } from 'react'
import {
  RefreshCw,
  Trash2,
  Loader2,
  Shield,
  Plus,
  X,
  LogOut,
  Zap,
  Download
} from 'lucide-react'
import clsx from 'clsx'
import { API_BASE, authFetch } from '../services/api'
import { connectAuthSSE } from '../services/authSSE'
import { useAuth } from '../context/AuthContext'
import { SignalHero } from '../components/SignalHero'

interface HealthStatus {
  status: string
  timestamp: string
  services: {
    // The API reports these as strings ('ok'/'error'/'not configured' and
    // 'configured'/'not configured') — booleans here hid that truthiness bug
    // where 'not configured' still rendered as connected/active.
    supabase: string
    gemini: string
    whatsapp: string
  }
}

interface WhatsAppState {
  status: string
  user: { name: string; phone: string } | null
}

interface BlockedSender {
  jid: string
  display_name: string | null
  type: string
}

export default function Settings() {
  const { logout } = useAuth()
  const [health, setHealth] = useState<HealthStatus | null>(null)
  const [whatsappState, setWhatsappState] = useState<WhatsAppState | null>(null)
  const [loading, setLoading] = useState(true)
  const [clearing, setClearing] = useState(false)
  // Synchronous latch for the destructive mutations below — confirm()s stay
  // before the latch so a cancelled confirm never strands it, and every
  // handler resets in finally. Rapid double-clicks otherwise both enter the
  // async deletion flow before the state flush.
  const mutationRef = useRef(false)
  const [signingOut, setSigningOut] = useState(false)
  const [deletingAccount, setDeletingAccount] = useState(false)

  // JOS wiki export state
  // Export privacy choices persist per-device — they look like settings and
  // users expect them to survive a reload.
  const [wikiIncludeSenders, setWikiIncludeSenders] = useState(() => localStorage.getItem('wiki_export_include_senders') === '1')
  const [wikiIncludeTasks, setWikiIncludeTasks] = useState(() => localStorage.getItem('wiki_export_include_tasks') === '1')
  useEffect(() => { localStorage.setItem('wiki_export_include_senders', wikiIncludeSenders ? '1' : '0') }, [wikiIncludeSenders])
  useEffect(() => { localStorage.setItem('wiki_export_include_tasks', wikiIncludeTasks ? '1' : '0') }, [wikiIncludeTasks])
  const [wikiExporting, setWikiExporting] = useState<'download' | 'write' | null>(null)
  const [wikiExportMessage, setWikiExportMessage] = useState<string | null>(null)
  const [dataExporting, setDataExporting] = useState<string | null>(null)
  const [dataExportMessage, setDataExportMessage] = useState<string | null>(null)

  // Privacy state
  const [blockedSenders, setBlockedSenders] = useState<BlockedSender[]>([])
  const [blockedLoadState, setBlockedLoadState] = useState<'loading' | 'ok' | 'error'>('loading')
  const [newJid, setNewJid] = useState('')
  const [newName, setNewName] = useState('')
  const [privacyLoading, setPrivacyLoading] = useState(false)

  // ── Privacy helpers ────────────────────────────────────────────────────────
  const fetchBlockedSenders = useCallback(async () => {
    try {
      const res = await authFetch(`${API_BASE}/privacy/blocked`)
      if (res.ok) {
        setBlockedSenders((await res.json()).data ?? [])
        setBlockedLoadState('ok')
      } else {
        // Failure-as-empty is dangerous here specifically: a visitor who
        // ignored a contact must never be told the list is empty when it
        // merely failed to load — the privacy guarantee looks gone.
        setBlockedLoadState('error')
      }
    } catch {
      setBlockedLoadState('error')
    }
  }, [])

  const addBlockedSender = async () => {
    const jid = newJid.trim()
    if (!jid) return
    setPrivacyLoading(true)
    try {
      const res = await authFetch(`${API_BASE}/privacy/blocked`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jid, display_name: newName.trim() || undefined }),
      })
      if (res.ok) {
        setNewJid('')
        setNewName('')
        await fetchBlockedSenders()
      }
    } finally {
      setPrivacyLoading(false)
    }
  }

  const removeBlockedSender = async (jid: string) => {
    setPrivacyLoading(true)
    try {
      await authFetch(`${API_BASE}/privacy/blocked/${encodeURIComponent(jid)}`, { method: 'DELETE' })
      await fetchBlockedSenders()
    } finally {
      setPrivacyLoading(false)
    }
  }
  // ────────────────────────────────────────────────────────────────────────────

  const fetchHealth = useCallback(async () => {
    setLoading(true)
    try {
      const res = await authFetch(`${API_BASE}/health`)
      const json = await res.json()
      setHealth(json)
    } catch (err) {
      console.error('Failed to fetch health:', err)
    } finally {
      setLoading(false)
    }
  }, [])

  // Fetch WhatsApp status separately for accurate connection status
  const fetchWhatsAppStatus = useCallback(async () => {
    try {
      const res = await authFetch(`${API_BASE}/whatsapp/status`)
      const json = await res.json()
      if (json.success) {
        setWhatsappState(json.data)
      }
    } catch (err) {
      console.error('Failed to fetch WhatsApp status:', err)
    }
  }, [])

  useEffect(() => {
    fetchHealth()
    fetchWhatsAppStatus()
    fetchBlockedSenders()

    // Session state is realtime operational data and already has a snapshot +
    // transition SSE channel; keep REST for the explicit Refresh action only.
    const connection = connectAuthSSE(`${API_BASE}/whatsapp/events`, (_eventName, eventData) => {
      try {
        setWhatsappState(JSON.parse(eventData))
      } catch { /* best-effort realtime update */ }
    })
    return () => connection.close()
  }, [fetchHealth, fetchWhatsAppStatus, fetchBlockedSenders])

  const clearAllData = async () => {
    if (!confirm('Are you sure you want to clear all messages and tasks? This cannot be undone.')) return
    if (mutationRef.current) return
    mutationRef.current = true

    setClearing(true)
    try {
      await authFetch(`${API_BASE}/logs`, { method: 'DELETE' })
      await authFetch(`${API_BASE}/messages/clear`, { method: 'DELETE' })
      await authFetch(`${API_BASE}/actions/clear`, { method: 'DELETE' })
      alert('All data cleared successfully!')
    } catch (err) {
      console.error('Failed to clear data:', err)
      alert('Failed to clear some data. Check console for details.')
    } finally {
      setClearing(false)
      mutationRef.current = false
    }
  }

  const handleSignOut = async () => {
    setSigningOut(true)
    try {
      await logout()
    } catch (e) {
      console.error('Sign out error:', e)
    } finally {
      setSigningOut(false)
    }
  }

  const handleDeleteAccount = async () => {
    if (!confirm('Delete your account permanently? All data (messages, tasks, history) will be erased. This cannot be undone.')) return
    if (!confirm('Are you absolutely sure? This is irreversible.')) return
    if (mutationRef.current) return
    mutationRef.current = true
    setDeletingAccount(true)
    try {
      const res = await authFetch(`${API_BASE}/auth/account`, { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) {
        throw new Error(json.message || `Account deletion failed (${res.status})`)
      }
      await logout()
    } catch (e: any) {
      console.error('Delete account error:', e)
      alert('Failed to delete account: ' + e.message)
    } finally {
      setDeletingAccount(false)
      mutationRef.current = false
    }
  }


  const exportDailyWiki = async (mode: 'download' | 'write') => {
    setWikiExporting(mode)
    setWikiExportMessage(null)
    try {
      const res = await authFetch(`${API_BASE}/wiki-export/daily`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          includeSenders: wikiIncludeSenders,
          includeTasks: wikiIncludeTasks,
          write: mode === 'write',
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `Export failed (${res.status})`)

      if (mode === 'download') {
        const blob = new Blob([json.data.markdown], { type: 'text/markdown' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = json.data.path.split('/').pop() || 'whatsapp-daily-summary.md'
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        URL.revokeObjectURL(url)
        setWikiExportMessage('Markdown downloaded. Raw message bodies were not included.')
      } else {
        setWikiExportMessage(`Written to JOS wiki: ${json.data.path}`)
      }
    } catch (err: any) {
      setWikiExportMessage(err.message || 'Wiki export failed')
    } finally {
      setWikiExporting(null)
    }
  }

  const exportData = async (kind: 'messages' | 'action-items', format: 'csv' | 'json') => {
    const key = `${kind}-${format}`
    setDataExporting(key)
    setDataExportMessage(null)
    try {
      const res = await authFetch(`${API_BASE}/${kind === 'action-items' ? 'actions' : kind}/export?format=${format}`)
      if (!res.ok) {
        const json = await res.json().catch(() => ({}))
        throw new Error(json.error || `Export failed (${res.status})`)
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${kind}-${new Date().toISOString().slice(0, 10)}.${format}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)
      setDataExportMessage(`${kind === 'messages' ? 'Messages' : 'Action items'} exported as ${format.toUpperCase()}.`)
    } catch (err: any) {
      setDataExportMessage(err.message || 'Export failed')
    } finally {
      setDataExporting(null)
    }
  }

  // Use whatsappState for accurate connection status
  const isWhatsAppConnected = whatsappState?.status === 'connected'

  return (
    <div className="max-w-3xl mx-auto overflow-hidden pb-10 px-4">
      <SignalHero
        eyebrow="Settings"
        title="Privacy and connection."
        description="Inspect connection health, private contacts, passive sync and export controls in one place."
        accent="blue"
        action={(
          <button
            type="button"
            aria-label="Refresh connection and service status"
            onClick={() => { fetchHealth(); fetchWhatsAppStatus(); }}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-soft)] hover:text-[var(--text-primary)] transition-colors"
          >
            <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        )}
      />

      {/* Connection Status */}
      <section className="mb-8">
        <div className="mb-3">
          <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide">Status</h2>
        </div>

        <div className="text-sm space-y-1">
          <div className="flex items-center gap-2">
            <span className={clsx(
              'w-2 h-2 rounded-full',
              isWhatsAppConnected ? 'bg-green-500' : 'bg-gray-400'
            )} />
            <span className="text-[var(--text-primary)]">WhatsApp</span>
            <span className="text-[var(--text-muted)]">
              {isWhatsAppConnected ? 'Connected' : 'Disconnected'}
            </span>
            {whatsappState?.user && (
              <span className="text-[var(--text-muted)] text-xs">({whatsappState.user.phone})</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className={clsx(
              'w-2 h-2 rounded-full',
              health?.services.gemini === 'configured' ? 'bg-green-500' : 'bg-gray-400'
            )} />
            <span className="text-[var(--text-primary)]">AI (Gemini)</span>
            <span className="text-[var(--text-muted)]">
              {health?.services.gemini === 'configured' ? 'Active' : 'Inactive'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className={clsx(
              'w-2 h-2 rounded-full',
              health?.services.supabase === 'ok' ? 'bg-green-500' : 'bg-gray-400'
            )} />
            <span className="text-[var(--text-primary)]">Database</span>
            <span className="text-[var(--text-muted)]">
              {health?.services.supabase === 'ok' ? 'Connected' : health?.services.supabase === 'error' ? 'Error' : 'Local storage'}
            </span>
          </div>
        </div>
      </section>

      <div className="divider" />

      {/* AI Status */}
      <section className="mb-8">
        <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide mb-3">AI Classification</h2>
        <div className="flex items-center gap-2 py-2 px-3 bg-[var(--bg-surface-soft)] rounded-lg">
          <Zap className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
          <div>
            <p className="text-sm text-[var(--text-primary)]">Automatic classification enabled</p>
            <p className="text-xs text-[var(--text-muted)]">Messages are classified automatically; Gemini enhancement depends on service availability.</p>
          </div>
        </div>
      </section>

      <div className="divider" />

      {/* Privacy */}
      <section className="mb-8">
        <div className="flex items-center gap-2 mb-1">
          <Shield className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide">Privacy &amp; Ignored Contacts</h2>
        </div>
        <p className="text-xs text-[var(--text-muted)] mb-3">
          Messages from contacts/groups below are stored privately — no AI classification or task creation.
        </p>

        {/* Blocked list */}
        <div className="space-y-1 mb-3">
          {blockedLoadState === 'error' && (
            <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5 flex items-center justify-between gap-2">
              <span>Couldn't load your ignored contacts — the list may not be empty. Your privacy rules still apply server-side.</span>
              <button onClick={() => { setBlockedLoadState('loading'); void fetchBlockedSenders() }} className="underline shrink-0">Retry</button>
            </div>
          )}
          {blockedLoadState === 'loading' && (
            <p className="text-xs text-[var(--text-muted)] italic">Loading…</p>
          )}
          {blockedLoadState === 'ok' && blockedSenders.length === 0 && (
            <p className="text-xs text-[var(--text-muted)] italic">No ignored contacts yet.</p>
          )}
          {blockedSenders.map((s) => (
            <div key={s.jid} className="flex items-center justify-between py-1.5 px-2 rounded bg-[var(--bg-secondary)]">
              <div className="min-w-0">
                <p className="text-sm text-[var(--text-primary)] truncate">{s.display_name || s.jid}</p>
                {s.display_name && <p className="text-xs text-[var(--text-muted)] truncate">{s.jid}</p>}
              </div>
              <div className="flex items-center gap-2 ml-2 shrink-0">
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-[var(--bg-tertiary)] text-[var(--text-muted)]">
                  {s.type}
                </span>
                <button
                  onClick={() => removeBlockedSender(s.jid)}
                  disabled={privacyLoading}
                  className="p-0.5 rounded hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-red-600 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Add form */}
        <div className="flex gap-2 flex-wrap">
          <input
            type="text"
            placeholder="Phone (+91...) or JID"
            value={newJid}
            onChange={(e) => setNewJid(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addBlockedSender()}
            className="flex-1 min-w-0 text-sm px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-1 focus:ring-[var(--text-muted)]"
          />
          <input
            type="text"
            placeholder="Name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && addBlockedSender()}
            className="w-full sm:w-32 text-sm px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg-primary)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-1 focus:ring-[var(--text-muted)]"
          />
          <button
            onClick={addBlockedSender}
            disabled={privacyLoading || !newJid.trim()}
            className="notion-btn flex items-center gap-1 text-sm shrink-0"
          >
            {privacyLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
            Add
          </button>
        </div>
      </section>

      {/* WhatsApp */}
      <section className="mb-8">
        <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide mb-3">WhatsApp</h2>
        <div className="flex items-center gap-2 py-2 px-3 bg-[var(--bg-surface-soft)] rounded-lg">
          <span className="w-2 h-2 rounded-full bg-green-500 shrink-0" />
          <p className="text-sm text-[var(--text-primary)]">Auto-connect enabled — WhatsApp reconnects automatically on startup and after disconnections.</p>
        </div>
      </section>

      <div className="divider" />

      {/* Data Export */}
      <section className="mb-8">
        <div className="flex items-center gap-2 mb-1">
          <Download className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide">Export Your Data</h2>
        </div>
        <p className="text-xs text-[var(--text-muted)] mb-3">
          Download a full copy of your messages or action items. CSV exports are formula-injection safe.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => exportData('messages', 'csv')} disabled={dataExporting !== null} className="notion-btn flex items-center gap-1 text-sm">
            {dataExporting === 'messages-csv' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
            Messages CSV
          </button>
          <button onClick={() => exportData('messages', 'json')} disabled={dataExporting !== null} className="notion-btn flex items-center gap-1 text-sm">
            {dataExporting === 'messages-json' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
            Messages JSON
          </button>
          <button onClick={() => exportData('action-items', 'csv')} disabled={dataExporting !== null} className="notion-btn flex items-center gap-1 text-sm">
            {dataExporting === 'action-items-csv' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
            Tasks CSV
          </button>
          <button onClick={() => exportData('action-items', 'json')} disabled={dataExporting !== null} className="notion-btn flex items-center gap-1 text-sm">
            {dataExporting === 'action-items-json' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
            Tasks JSON
          </button>
        </div>
        {dataExportMessage && (
          <p className="text-xs text-[var(--text-muted)] mt-2">{dataExportMessage}</p>
        )}
      </section>

      <div className="divider" />

      {/* JOS Wiki Export */}
      <section className="mb-8">
        <div className="flex items-center gap-2 mb-1">
          <Download className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide">JOS Wiki Export</h2>
        </div>
        <p className="text-xs text-[var(--text-muted)] mb-3">
          Export today's privacy-preserving daily summary as markdown. Raw message bodies are never included.
        </p>
        <div className="space-y-2 mb-3">
          <label className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
            <input type="checkbox" checked={wikiIncludeSenders} onChange={(e) => setWikiIncludeSenders(e.target.checked)} />
            Include most active contact names
          </label>
          <label className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
            <input type="checkbox" checked={wikiIncludeTasks} onChange={(e) => setWikiIncludeTasks(e.target.checked)} />
            Include task titles
          </label>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => exportDailyWiki('download')}
            disabled={wikiExporting !== null}
            className="notion-btn flex items-center gap-1 text-sm"
          >
            {wikiExporting === 'download' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Download className="w-3 h-3" />}
            Download markdown
          </button>
          <button
            onClick={() => exportDailyWiki('write')}
            disabled={wikiExporting !== null}
            className="notion-btn flex items-center gap-1 text-sm"
          >
            {wikiExporting === 'write' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
            Write to JOS wiki
          </button>
        </div>
        {wikiExportMessage && (
          <p className="text-xs text-[var(--text-muted)] mt-2">{wikiExportMessage}</p>
        )}
      </section>

      <div className="divider" />

      {/* Danger Zone */}
      <section>
        <h2 className="text-xs font-medium text-red-600 uppercase tracking-wide mb-3">Danger Zone</h2>

        {/* Sign Out */}
        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-sm text-[var(--text-primary)]">Sign Out</p>
            <p className="text-xs text-[var(--text-muted)]">Log out of your account</p>
          </div>
          <button
            onClick={handleSignOut}
            disabled={signingOut}
            className="text-sm text-[var(--text-muted)] hover:text-[var(--text-primary)] flex items-center gap-1"
          >
            {signingOut ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
            {signingOut ? 'Signing out...' : 'Sign Out'}
          </button>
        </div>

        {/* Clear Data */}
        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-sm text-[var(--text-primary)]">Clear All Data</p>
            <p className="text-xs text-[var(--text-muted)]">Delete all messages, tasks, and logs</p>
          </div>
          <button
            onClick={clearAllData}
            disabled={clearing}
            className="text-sm text-red-600 hover:text-red-600 flex items-center gap-1"
          >
            {clearing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            {clearing ? 'Clearing...' : 'Clear'}
          </button>
        </div>

        {/* Delete Account */}
        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-sm text-red-600">Delete Account</p>
            <p className="text-xs text-[var(--text-muted)]">Permanently erase your account and all data</p>
          </div>
          <button
            onClick={handleDeleteAccount}
            disabled={deletingAccount}
            className="text-sm text-red-600 hover:text-red-700 font-medium flex items-center gap-1"
          >
            {deletingAccount ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            {deletingAccount ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </section>

      {/* Version */}
      <p className="text-xs text-[var(--text-muted)] text-center mt-8">
        Mindline v1.0
      </p>
    </div>
  )
}
