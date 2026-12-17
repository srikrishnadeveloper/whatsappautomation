/**
 * Analytics Page — message trends and productivity metrics
 * Pure SVG charts (no chart library) fed by the existing /api/stats endpoints.
 */

import { useEffect, useState } from 'react'
import { RefreshCw, TrendingUp, Users, CheckSquare, AlertTriangle } from 'lucide-react'
import { API_BASE, authFetch } from '../services/api'
import clsx from 'clsx'
import { SignalHero } from '../components/SignalHero'

interface Overview {
  total_messages: number
  recent_24h: number
  tasks_created: number
  pending_review: number
}

interface StatsData {
  overview: Overview
  by_classification: Record<string, number>
  by_priority: Record<string, number>
}

interface TimelinePoint {
  date: string
  total: number
  work: number
  study: number
  ignore: number
}

interface SenderCount {
  sender: string
  count: number
}

interface ActionStats {
  total: number
  pending: number
  inProgress: number
  completed: number
  overdue: number
  todayDue: number
}

const CLASSIFICATION_COLORS: Record<string, string> = {
  work: '#3b82f6',
  study: '#8b5cf6',
  personal: '#10b981',
  urgent: '#ef4444',
  ignore: '#9ca3af',
  private: '#6b7280',
  sent: '#d1d5db',
  casual: '#f59e0b',
  spam: '#fca5a5',
}

function colorFor(key: string, index: number): string {
  if (CLASSIFICATION_COLORS[key]) return CLASSIFICATION_COLORS[key]
  const fallback = ['#3b82f6', '#8b5cf6', '#10b981', '#f59e0b', '#ef4444', '#06b6d4']
  return fallback[index % fallback.length]
}

export default function Analytics() {
  const [stats, setStats] = useState<StatsData | null>(null)
  const [timeline, setTimeline] = useState<TimelinePoint[]>([])
  const [senders, setSenders] = useState<SenderCount[]>([])
  const [actionStats, setActionStats] = useState<ActionStats | null>(null)
  const [days, setDays] = useState(14)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setLoading(true)
    setError(null)
    try {
      const [statsRes, timelineRes, sendersRes, actionsRes] = await Promise.all([
        authFetch(`${API_BASE}/stats`),
        authFetch(`${API_BASE}/stats/timeline?days=${days}`),
        authFetch(`${API_BASE}/stats/top-senders?limit=8`),
        authFetch(`${API_BASE}/actions/stats`),
      ])
      if (!statsRes.ok) throw new Error(`Stats failed (${statsRes.status})`)
      const statsJson = await statsRes.json()
      setStats(statsJson.data)
      if (timelineRes.ok) {
        const t = await timelineRes.json()
        setTimeline(t.data || [])
      }
      if (sendersRes.ok) {
        const s = await sendersRes.json()
        setSenders(s.data || [])
      }
      if (actionsRes.ok) {
        const a = await actionsRes.json()
        setActionStats(a.data)
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load analytics')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [days])

  const maxTimelineTotal = Math.max(1, ...timeline.map(t => t.total))
  const maxSenderCount = Math.max(1, ...senders.map(s => s.count))
  const classificationEntries = Object.entries(stats?.by_classification || {}).sort((a, b) => b[1] - a[1])
  const priorityEntries = Object.entries(stats?.by_priority || {}).sort((a, b) => b[1] - a[1])
  const maxClassification = Math.max(1, ...classificationEntries.map(([, c]) => c))
  const maxPriority = Math.max(1, ...priorityEntries.map(([, c]) => c))
  const completionRate = actionStats && actionStats.total > 0
    ? Math.round((actionStats.completed / actionStats.total) * 100)
    : 0

  return (
    <div className="max-w-5xl mx-auto px-4 pb-10">
      <SignalHero
        eyebrow="attention telemetry"
        title="The switchboard shows where attention actually went."
        description="Volume, sender concentration, classification mix and completion rate make the cost of incoming chatter visible instead of anecdotal."
        accent="blue"
        stats={[
          { label: 'messages', value: stats?.overview.total_messages ?? '—', tone: 'blue' },
          { label: 'last 24h', value: stats?.overview.recent_24h ?? '—', tone: 'green' },
          { label: 'tasks', value: stats?.overview.tasks_created ?? '—', tone: 'violet' },
          { label: 'review', value: stats?.overview.pending_review ?? '—', tone: 'amber' },
        ]}
        action={(
          <button onClick={load} className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-xs font-semibold text-white hover:bg-white/15 transition-colors" title="Refresh">
            <RefreshCw className={clsx('w-3.5 h-3.5', loading && 'animate-spin')} />
            Refresh
          </button>
        )}
      />

      {error && (
        <div className="mb-4 p-3 text-sm text-red-600 bg-red-50 dark:bg-red-900/20 rounded-lg">{error}</div>
      )}

      {/* Overview cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-8">
        {[
          { label: 'WhatsApp messages', value: stats?.overview.total_messages ?? '—' },
          { label: 'Last 24 hours', value: stats?.overview.recent_24h ?? '—' },
          { label: 'Tasks created', value: stats?.overview.tasks_created ?? '—' },
          { label: 'Pending review', value: stats?.overview.pending_review ?? '—' },
        ].map(card => (
          <div key={card.label} className="p-3 rounded-lg border border-[var(--border)] bg-[var(--bg-surface-soft)]">
            <p className="text-2xl font-semibold text-[var(--text-primary)]">{card.value}</p>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">{card.label}</p>
          </div>
        ))}
      </div>

      {/* Timeline chart */}
      <section className="mb-8">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5" /> Messages per day
          </h2>
          <div className="flex gap-1">
            {[7, 14, 30].map(d => (
              <button
                key={d}
                onClick={() => setDays(d)}
                className={clsx(
                  'px-2 py-0.5 text-xs rounded',
                  days === d ? 'bg-[var(--accent-primary)] text-white' : 'text-[var(--text-muted)] hover:bg-[var(--bg-hover)]'
                )}
              >
                {d}d
              </button>
            ))}
          </div>
        </div>
        {timeline.length === 0 ? (
          <p className="text-sm text-[var(--text-muted)] py-6 text-center">No messages in this period</p>
        ) : (
          <>
            <div className="flex items-end gap-1 h-36">
              {timeline.map(point => {
                const other = point.total - point.work - point.study - point.ignore
                const scale = 100 / maxTimelineTotal
                return (
                  <div key={point.date} className="flex-1 h-full flex flex-col justify-end gap-px group relative" title={`${point.date}: ${point.total} messages`}>
                    {point.work > 0 && <div style={{ height: `${point.work * scale}%`, background: '#3b82f6' }} className="rounded-sm" />}
                    {point.study > 0 && <div style={{ height: `${point.study * scale}%`, background: '#8b5cf6' }} className="rounded-sm" />}
                    {other > 0 && <div style={{ height: `${other * scale}%`, background: '#10b981' }} className="rounded-sm" />}
                    {point.ignore > 0 && <div style={{ height: `${point.ignore * scale}%`, background: '#d1d5db' }} className="rounded-sm" />}
                    <div className="absolute -top-7 left-1/2 -translate-x-1/2 hidden group-hover:block text-[10px] bg-black text-white px-1.5 py-0.5 rounded whitespace-nowrap z-10">
                      {point.date.slice(5)} · {point.total}
                    </div>
                  </div>
                )
              })}
            </div>
            {/* x-axis date labels — sparse enough to stay readable at 30 bars */}
            <div className="flex gap-1 mt-1">
              {timeline.map((point, i) => {
                const step = days <= 7 ? 1 : days <= 14 ? 2 : 5
                const show = i % step === 0 || i === timeline.length - 1
                return (
                  <div key={point.date} className="flex-1 text-center text-[9px] text-[var(--text-muted)] leading-none">
                    {show ? `${Number(point.date.slice(8))}/${Number(point.date.slice(5, 7))}` : ''}
                  </div>
                )
              })}
            </div>
            <div className="flex gap-4 mt-2 text-[10px] text-[var(--text-muted)]">
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm" style={{ background: '#3b82f6' }} /> Work</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm" style={{ background: '#8b5cf6' }} /> Study</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm" style={{ background: '#10b981' }} /> Other</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-sm" style={{ background: '#d1d5db' }} /> Ignored</span>
            </div>
          </>
        )}
      </section>

      <div className="grid sm:grid-cols-2 gap-6 mb-8">
        {/* Classification breakdown */}
        <section>
          <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide mb-3">By classification</h2>
          {classificationEntries.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">No data yet</p>
          ) : (
            <div className="space-y-2">
              {classificationEntries.map(([name, count], i) => (
                <div key={name}>
                  <div className="flex justify-between text-xs mb-0.5">
                    <span className="text-[var(--text-primary)] capitalize">{name}</span>
                    <span className="text-[var(--text-muted)]">{count}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--bg-hover)] overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${(count / maxClassification) * 100}%`, background: colorFor(name, i) }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Priority breakdown */}
        <section>
          <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide mb-3">By priority</h2>
          {priorityEntries.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">No data yet</p>
          ) : (
            <div className="space-y-2">
              {priorityEntries.map(([name, count]) => (
                <div key={name}>
                  <div className="flex justify-between text-xs mb-0.5">
                    <span className="text-[var(--text-primary)] capitalize">{name}</span>
                    <span className="text-[var(--text-muted)]">{count}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--bg-hover)] overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${(count / maxPriority) * 100}%`,
                        background: name === 'urgent' ? '#ef4444' : name === 'high' ? '#f97316' : name === 'medium' ? '#3b82f6' : '#d1d5db',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="grid sm:grid-cols-2 gap-6 mb-8">
        {/* Top senders */}
        <section>
          <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide mb-3 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" /> Most active senders
          </h2>
          {senders.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">No data yet</p>
          ) : (
            <div className="space-y-2">
              {senders.map(({ sender, count }) => (
                <div key={sender}>
                  <div className="flex justify-between text-xs mb-0.5 gap-2">
                    <span className="text-[var(--text-primary)] truncate">{sender}</span>
                    <span className="text-[var(--text-muted)] shrink-0">{count}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--bg-hover)] overflow-hidden">
                    <div className="h-full rounded-full bg-indigo-400" style={{ width: `${(count / maxSenderCount) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Task completion */}
        <section>
          <h2 className="text-xs font-medium text-[var(--text-muted)] uppercase tracking-wide mb-3 flex items-center gap-1.5">
            <CheckSquare className="w-3.5 h-3.5" /> Task completion
          </h2>
          {!actionStats ? (
            <p className="text-sm text-[var(--text-muted)]">No data yet</p>
          ) : (
            <div>
              <div className="flex items-end gap-2 mb-2">
                <p className="text-3xl font-semibold text-[var(--text-primary)]">{completionRate}%</p>
                <p className="text-xs text-[var(--text-muted)] pb-1">
                  {actionStats.completed} of {actionStats.total} completed
                </p>
              </div>
              <div className="h-2 rounded-full bg-[var(--bg-hover)] overflow-hidden mb-4">
                <div className="h-full rounded-full bg-emerald-500" style={{ width: `${completionRate}%` }} />
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded bg-[var(--bg-surface-soft)]">
                  <p className="text-[var(--text-primary)] font-medium">{actionStats.pending}</p>
                  <p className="text-[var(--text-muted)]">Pending</p>
                </div>
                <div className="p-2 rounded bg-[var(--bg-surface-soft)]">
                  <p className="text-[var(--text-primary)] font-medium">{actionStats.todayDue}</p>
                  <p className="text-[var(--text-muted)]">Due today</p>
                </div>
                {actionStats.overdue > 0 && (
                  <div className="p-2 rounded bg-red-50 dark:bg-red-900/20 col-span-2 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-red-500" />
                    <p className="text-red-600 dark:text-red-400">{actionStats.overdue} overdue</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
