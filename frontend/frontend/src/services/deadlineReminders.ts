/**
 * Deadline reminders — browser notifications for due/overdue action items.
 * Polls the action-items API while the app is open and fires a Notification
 * when a task is due today or overdue. Dedupe is per-task-per-day in
 * localStorage so a long-open tab doesn't re-nag every poll.
 */

import { API_BASE, authFetch } from './api'
import { localDateString } from '../utils/dates'

const PERMISSION_KEY = 'mindline_notify_permission_asked'
const NOTIFIED_KEY = 'mindline_notified_tasks'

interface ActionItemLite {
  id: string
  title: string
  status: string
  dueDate: string | null
  dueTime?: string | null
}

function notifiedToday(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(NOTIFIED_KEY) || '{}')
    const today = localDateString()
    return new Set(Array.isArray(raw[today]) ? raw[today] : [])
  } catch {
    return new Set()
  }
}

function markNotified(ids: string[]) {
  try {
    const today = localDateString()
    const set = notifiedToday()
    ids.forEach(id => set.add(id))
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify({ [today]: [...set] }))
  } catch { /* storage full/blocked — non-fatal */ }
}

async function ensurePermission(): Promise<boolean> {
  if (!('Notification' in window)) return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  // Only ask once per browser — repeated prompts are annoying and browsers
  // may block them outside a user gesture anyway.
  if (localStorage.getItem(PERMISSION_KEY)) return false
  localStorage.setItem(PERMISSION_KEY, '1')
  try {
    const result = await Notification.requestPermission()
    return result === 'granted'
  } catch {
    return false
  }
}

// Exported for oracle tests — the classification contract is correctness-critical:
// misclassification either spams the user or silently drops reminders.
export function dueState(item: ActionItemLite): 'overdue' | 'due-today' | null {
  if (!item.dueDate || item.status === 'completed' || item.status === 'cancelled') return null
  const today = localDateString()
  const due = item.dueDate.slice(0, 10)
  if (due < today) return 'overdue'
  if (due === today) return 'due-today'
  return null
}

async function checkDeadlines() {
  try {
    const res = await authFetch(`${API_BASE}/actions?limit=200`)
    if (!res.ok) return
    const json = await res.json()
    if (!json.success) return

    const items: ActionItemLite[] = json.data || []
    const already = notifiedToday()
    const dueItems = items
      .map(item => ({ item, state: dueState(item) }))
      .filter((x): x is { item: ActionItemLite; state: 'overdue' | 'due-today' } => x.state !== null)
      .filter(x => !already.has(`${x.state}:${x.item.id}`))

    if (!dueItems.length) return
    if (!(await ensurePermission())) return

    const overdue = dueItems.filter(x => x.state === 'overdue')
    const dueToday = dueItems.filter(x => x.state === 'due-today')

    if (overdue.length) {
      const first = overdue[0].item.title
      const body = overdue.length === 1 ? first : `${first} and ${overdue.length - 1} more`
      new Notification('Overdue task' + (overdue.length > 1 ? 's' : ''), { body, tag: 'mindline-overdue' })
    }
    if (dueToday.length) {
      const first = dueToday[0].item.title
      const body = dueToday.length === 1 ? first : `${first} and ${dueToday.length - 1} more`
      new Notification('Due today', { body, tag: 'mindline-due-today' })
    }

    markNotified(dueItems.map(x => `${x.state}:${x.item.id}`))
  } catch { /* offline / unauthenticated — silently skip */ }
}

let activeConsumers = 0
let pollTimer: ReturnType<typeof setTimeout> | null = null
let checkInFlight = false
let lastCheckStartedAt = 0

const REMINDER_INTERVAL_MS = 15 * 60 * 1000

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden
}

function clearScheduledPoll() {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
}

function schedulePoll(delayMs = REMINDER_INTERVAL_MS) {
  if (activeConsumers === 0 || pageHidden() || pollTimer) return
  pollTimer = setTimeout(() => {
    pollTimer = null
    void runDeadlineCheck()
  }, delayMs)
}

async function runDeadlineCheck() {
  // Deadline reminders are product refresh, not a backend keep-alive. Hidden
  // tabs do not need notifications they cannot display usefully, and recursive
  // scheduling plus this guard prevents overlapping /actions requests.
  if (checkInFlight || pageHidden()) return
  const elapsedSinceLastCheck = Date.now() - lastCheckStartedAt
  if (lastCheckStartedAt > 0 && elapsedSinceLastCheck < REMINDER_INTERVAL_MS) {
    // Visibility cycling must not become a faster polling loop. A fresh check
    // remains valid; reconcile only once the normal interval has elapsed.
    schedulePoll(REMINDER_INTERVAL_MS - elapsedSinceLastCheck)
    return
  }
  lastCheckStartedAt = Date.now()
  checkInFlight = true
  try {
    await checkDeadlines()
  } finally {
    checkInFlight = false
    schedulePoll()
  }
}

function onVisibilityChange() {
  if (pageHidden()) {
    clearScheduledPoll()
    return
  }
  // Visibility return is the reconciliation point. If a check is already in
  // flight this is a no-op; otherwise it refreshes stale reminder state once.
  void runDeadlineCheck()
}

/**
 * Start visible-only deadline reminders and return their stop function.
 * The scheduler is reference-counted so logout/route teardown cannot leave an
 * unauthenticated tab polling /actions in the background.
 */
export function startDeadlineReminders(): () => void {
  activeConsumers += 1
  if (activeConsumers === 1 && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
    // First check shortly after login settles, then every 15 minutes while
    // visible. Hidden tabs cancel the timer rather than merely relying on
    // browser throttling; returning visible reconciles immediately.
    schedulePoll(20_000)
  }

  let released = false
  return () => {
    if (released) return
    released = true
    activeConsumers = Math.max(0, activeConsumers - 1)
    if (activeConsumers === 0) {
      clearScheduledPoll()
      // Reminder freshness is account/session-scoped. Once the last owner is
      // gone, a later sign-in must receive its own initial check instead of
      // inheriting the previous owner's fifteen-minute freshness window.
      lastCheckStartedAt = 0
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
    }
  }
}
