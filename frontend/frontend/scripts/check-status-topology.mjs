#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repo = path.resolve(root, '../..')
const read = (...parts) => fs.readFileSync(path.join(repo, ...parts), 'utf8')

const layout = read('frontend/frontend/src/components/Layout.tsx')
const settings = read('frontend/frontend/src/pages/Settings.tsx')
const connect = read('frontend/frontend/src/pages/Connect.tsx')
const actions = read('frontend/frontend/src/pages/ActionItems.tsx')
const dashboard = read('frontend/frontend/src/pages/Dashboard.tsx')
const deadlines = read('frontend/frontend/src/services/deadlineReminders.ts')
const banner = read('frontend/frontend/src/components/BackendStatusBanner.tsx')
const sse = read('frontend/frontend/src/services/authSSE.ts')
const whatsapp = read('backend/src/services/whatsapp-integrated.ts')
const workflow = read('.github/workflows/keep-warm.yml')

let passed = 0
function check(name, condition) {
  if (!condition) {
    console.error(`FAIL ${name}`)
    process.exitCode = 1
    return
  }
  passed += 1
  console.log(`PASS ${name}`)
}

check('layout does not poll REST WhatsApp status', !layout.includes('setInterval(fetchStatus'))
check('layout uses SSE as the foreground session-state channel', layout.includes('/whatsapp/events') && layout.includes('initial snapshot'))
check('settings does not poll REST WhatsApp status', !settings.includes('setInterval(fetchWhatsAppStatus'))
check('settings subscribes to SSE while keeping explicit refresh manual', settings.includes('connectAuthSSE') && settings.includes('fetchWhatsAppStatus();'))
check('connect page never uses timed REST status polling', !connect.includes('fetchStatus(false)'))
check('connect activity log uses SSE with connected-frame reconciliation', connect.includes('/logs/stream') && connect.includes("data?.type === 'connected'") && connect.includes('void fetchLogs()'))
check('connect activity log has no timed REST polling effect', !connect.includes('pollInterval') && !connect.includes('setInterval(() => {\n      if (!document.hidden) fetchLogs()'))
check('connect activity log stream closes while hidden', connect.includes('if (document.hidden) closeStream()') && connect.includes('else openStream()'))
check('connect QR image refresh pauses while hidden', connect.includes('loadWhenVisible') && connect.includes("document.addEventListener('visibilitychange', onVisibilityChange)"))
check('action stream connected frame reconciles missed mutations', actions.includes("eventName === 'connected'") && actions.includes('fetchItemsRef.current()'))
check('backend banner has no recurring interval', !banner.includes('setInterval'))
check('backend banner bounds automatic degraded retries', banner.includes('RETRY_DELAYS_MS') && banner.includes('attemptsRef.current < RETRY_DELAYS_MS.length'))
check('backend banner exposes manual recovery after bounded attempts', banner.includes('Retry now') && banner.includes('retryNow'))
check('SSE recovery uses exponential backoff helper', sse.includes('sseRetryDelayMs') && sse.includes('2 ** (failureCount - 1)'))
check('SSE pending reconnects pause while hidden', sse.includes('visibilitychange') && sse.includes('pageHidden()'))
check('Render web-health self-ping is absent', !/selfPing|startSelfPing|stopSelfPing|RENDER_EXTERNAL_URL/.test(whatsapp))
check('WhatsApp product reconnect watchdog remains', whatsapp.includes('startReconnectWatchdog()') && whatsapp.includes('stopReconnectWatchdog()'))
check('WhatsApp protocol keepalive remains distinct and preserved', whatsapp.includes('keepAliveIntervalMs: 15000'))
check('Gmail passive refresh is non-overlapping and hidden-aware', dashboard.includes('inFlight') && dashboard.includes('schedulePoll()') && dashboard.includes('document.hidden'))
check('dashboard never triggers timed client-side Gmail synchronization', !dashboard.includes('/gmail/check-new') && dashboard.includes('GMAIL_PASSIVE_REFRESH_MS = 180_000'))
check('manual Gmail synchronization remains explicit', dashboard.includes('handleGmailSync') && dashboard.includes('`${API_BASE}/gmail/sync`'))
check('Gmail passive visibility resume uses freshness remainder', dashboard.includes('gmailReadStartedAtRef') && dashboard.includes('GMAIL_PASSIVE_REFRESH_MS - elapsed'))
check('deadline reminder checks are non-overlapping and hidden-aware', deadlines.includes('checkInFlight') && deadlines.includes('pageHidden()') && deadlines.includes('visibilitychange'))
check('deadline reminders do not use a fixed network interval', !deadlines.includes('setInterval') && deadlines.includes('setTimeout'))
check('deadline reminder scheduler stops with authenticated layout ownership', deadlines.includes('activeConsumers') && deadlines.includes('removeEventListener') && layout.includes('return startDeadlineReminders()'))
check('deadline reminder visibility resume cannot accelerate fresh polling', deadlines.includes('lastCheckStartedAt') && deadlines.includes('REMINDER_INTERVAL_MS - elapsedSinceLastCheck'))
check('deadline reminder freshness resets when ownership ends', deadlines.includes('lastCheckStartedAt = 0'))
check('keep-warm workflow is manual-only', !workflow.includes('schedule:') && workflow.includes('workflow_dispatch:'))

if (process.exitCode) process.exit(1)
console.log(`${passed}/28 status-topology pins passed`)
