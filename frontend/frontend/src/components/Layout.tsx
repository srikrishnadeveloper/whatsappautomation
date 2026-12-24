/**
 * Layout Component - Notion-style
 * Minimal sidebar, clean workspace area
 */

import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  Inbox,
  Settings,
  Menu,
  Smartphone,
  CheckSquare,
  LogOut,
  MessageSquare,
  BarChart3, CalendarDays
} from 'lucide-react'
import { useState, useEffect } from 'react'
import clsx from 'clsx'
import { useAuth } from '../context/AuthContext'
import { API_BASE } from '../services/api'
import { connectAuthSSE } from '../services/authSSE'
import BackendStatusBanner from './BackendStatusBanner'
import { startDeadlineReminders } from '../services/deadlineReminders'

const navigation = [
  { name: 'Inbox',           href: '/dashboard', icon: Inbox },
  { name: 'Tasks',           href: '/tasks',     icon: CheckSquare },
  { name: 'AI Chat',         href: '/search',    icon: MessageSquare },
  { name: 'Analytics',       href: '/analytics', icon: BarChart3 },
  { name: 'Digest',          href: '/digest',    icon: CalendarDays },
  { name: 'Connect WhatsApp', href: '/',          icon: Smartphone },
  { name: 'Settings',        href: '/settings',  icon: Settings },
]

interface WhatsAppStatus {
  status: 'connected' | 'disconnected' | 'connecting' | 'qr_ready' | 'initializing' | 'error'
  messagesProcessed: number
  user?: { name: string; phone: string } | null
}

export default function Layout() {
  const browserDemoActive = (() => { try { return localStorage.getItem('mindline.browser-demo.active') === '1' } catch { return false } })()
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [waStatus, setWaStatus] = useState<WhatsAppStatus>({
    status: 'disconnected',
    messagesProcessed: 0
  })
  const location = useLocation()
  const navigate = useNavigate()
  const { user, logout } = useAuth()

  useEffect(() => {
    if (!user) return undefined
    return startDeadlineReminders()
  }, [user])

  // Keyboard shortcuts — power-user navigation. Ignored while typing in
  // inputs/textareas or with modifier keys held.
  useEffect(() => {
    const shortcuts: Record<string, string> = {
      'i': '/dashboard',
      't': '/tasks',
      'a': '/analytics',
      'c': '/search',
      's': '/settings',
      'w': '/',
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable) {
        // '/' inside non-input contexts focuses search; inside inputs let them type
        return
      }
      const dest = shortcuts[e.key.toLowerCase()]
      if (dest) {
        e.preventDefault()
        navigate(dest)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  useEffect(() => {
    if (!sidebarOpen) return
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false)
    }
    window.addEventListener('keydown', onEscape)
    return () => window.removeEventListener('keydown', onEscape)
  }, [sidebarOpen])

  const handleLogout = async () => {
    // Browser-local demo: there is no session to sign out of. What the visitor
    // means by this control is leaving the demo — anything else is a button
    // that appears to work while doing nothing.
    if (browserDemoActive) {
      try {
        localStorage.removeItem('mindline.browser-demo.active')
        localStorage.removeItem('mindline.browser-demo.state.v2')
        localStorage.removeItem('mindline.browser-demo.chat.v1')
      } catch {}
      window.location.href = '/welcome'
      return
    }
    await logout()
    navigate('/login')
  }

  useEffect(() => {
    // The SSE stream sends an initial snapshot and every state transition; REST
  // status polling here would duplicate the same operational channel.
  const connection = connectAuthSSE(`${API_BASE}/whatsapp/events`, (_eventName, eventData) => {
      try {
        const data = JSON.parse(eventData)
        setWaStatus(data)
      } catch { /* best-effort background operation */ }
    })
    return () => connection.close()
  }, [])

  const isConnected = waStatus.status === 'connected'

  return (
    <div className="h-screen bg-[var(--bg-primary)] flex font-sans text-[var(--text-primary)] overflow-hidden w-full">
      {/* WCAG 2.4.1: keyboard users must not tab through the whole sidebar per page */}
      <a href="#main-content" className="skip-link">Skip to main content</a>
      {/* Mobile sidebar backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/20 backdrop-blur-sm z-40 lg:hidden transition-opacity"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Main content */}
      <div className="signal-main flex-1 lg:ml-64 h-screen flex flex-col transition-all duration-300 min-w-0 w-full overflow-hidden">
        {/* Top bar - mobile only */}
        <header className="lg:hidden flex items-center justify-between px-4 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/80 backdrop-blur-md sticky top-0 z-30 flex-shrink-0">
          <div className="flex items-center gap-3">
            <button
              className="p-2 -ml-2 rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface-soft)] transition-colors"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-semibold text-[var(--text-primary)]">
              {navigation.find(n => n.href === location.pathname)?.name || 'Mindline'}
            </span>
          </div>
        </header>

        {/* Page content */}
        <main id="main-content" tabIndex={-1} className="flex-1 p-3 sm:p-6 lg:p-7 max-w-7xl mx-auto w-full animate-fade-in overflow-x-hidden overflow-y-auto relative min-h-0">
          <BackendStatusBanner />
          <Outlet />
        </main>
      </div>
      {/* Sidebar */}
      <aside aria-label="Workspace navigation" className={clsx(
        "fixed top-0 left-0 z-50 h-full w-64 switchboard-sidebar border-r border-[var(--border-subtle)] flex flex-col lg:translate-x-0 transition-transform duration-300 ease-in-out shadow-soft-lg lg:shadow-none",
        sidebarOpen ? "translate-x-0" : "-translate-x-full"
      )}>
        {/* Workspace Header */}
        <div className="px-4 py-5 mb-2">
          <div className="flex items-center gap-3 px-2 py-1.5 rounded-lg transition-colors group">
            <div className="w-8 h-8 rounded-xl bg-[var(--accent-light)] border border-[rgba(8,116,86,0.18)] flex items-center justify-center relative shrink-0" role="img" aria-label="Mindline Logo">
              <MessageSquare className="w-4 h-4 text-[var(--accent-primary)]" />
              <span className="absolute -right-0.5 -top-0.5 w-2 h-2 rounded-full bg-[var(--accent-primary)] border border-[var(--bg-surface)]" />
            </div>
            <div className="flex-1 min-w-0">
              <h1 className="text-sm font-semibold text-[var(--text-primary)] truncate leading-tight">
                Mindline
              </h1>
              <p className="text-xs text-[var(--text-muted)] truncate">
                Message tasks
              </p>
              {(import.meta.env.VITE_DEMO_BYPASS === '1' || browserDemoActive) && (
                browserDemoActive && import.meta.env.VITE_DEMO_BYPASS !== '1' ? (
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        localStorage.removeItem('mindline.browser-demo.active')
                        localStorage.removeItem('mindline.browser-demo.state.v2')
                      } catch {}
                      window.location.href = '/welcome'
                    }}
                    className="inline-block mt-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-800 dark:text-amber-400 border border-amber-500/30 hover:bg-amber-500/30 transition-colors cursor-pointer"
                    title="Browser-local demo — fixture data rendered entirely in your browser; nothing is sent anywhere. Click to exit the demo."
                  >
                    Browser-local demo · exit
                  </button>
                ) : (
                  <span className="inline-block mt-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-500/15 text-amber-800 dark:text-amber-400 border border-amber-500/30">
                    Demo data
                  </span>
                )
              )}
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-3 space-y-0.5 overflow-y-auto">
          <div className="px-3 mb-2 text-xs font-medium text-[var(--text-muted)] uppercase tracking-wider">
            Workspace
          </div>
          {navigation.map((item) => {
            const isItemActive = location.pathname === item.href
            return (
              <NavLink
                key={item.name}
                to={item.href}
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) => clsx(
                  "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-all duration-200 group relative",
                  isActive
                    ? "bg-[var(--accent-light)] text-[var(--accent-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-soft)] hover:text-[var(--text-primary)]"
                )}
              >
                <item.icon className={clsx(
                  "w-[18px] h-[18px] transition-colors",
                  isItemActive ? "text-[var(--accent-primary)]" : "text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]"
                )} />
                <span>{item.name}</span>
                {item.name === 'Connect WhatsApp' && isConnected && (
                  <span className="ml-auto text-[10px] font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-400">on</span>
                )}
              </NavLink>
            )
          })}
        </nav>

        {/* Bottom Section */}
        <div className="p-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {/* User Profile */}
          {user && (
            <div className="flex items-center gap-3 px-2 py-2 mb-2 rounded-lg transition-colors">
              <div className="w-8 h-8 rounded-full bg-[var(--bg-surface-soft)] border border-[var(--border-subtle)] flex items-center justify-center text-xs font-medium text-[var(--text-secondary)]">
                {user.fullName?.charAt(0) || user.email.charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-[var(--text-primary)] truncate">
                  {user.fullName || 'User'}
                </p>
                <p className="text-xs text-[var(--text-muted)] truncate">
                  {user.email}
                </p>
              </div>
            </div>
          )}

          <div className="hidden lg:block px-2 pb-2 text-[10px] text-[var(--text-muted)]">
            Shortcuts: I inbox · T tasks · C chat
          </div>
          <div className="mt-2">
            <button
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-red-600 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-md hover:bg-red-50 hover:border-red-100 transition-all"
            >
              <LogOut className="w-3.5 h-3.5" />
              {browserDemoActive ? 'Exit demo' : 'Log out'}
            </button>
          </div>
        </div>
      </aside>

    </div>
  )
}
