import { useEffect, useState } from 'react'
import { API_BASE, authFetch } from '../services/api'
import { parseLocalDate } from '../utils/dates'
import { SignalHero } from '../components/SignalHero'

interface DigestData {
  date: string
  narrative: string
  highlights: string[]
  stats: {
    totalMessages: number
    totalSenders: number
    urgentMessages: number
    tasksCreated: number
    tasksCompleted: number
    categories: Record<string, number>
    topSenders: Array<{ sender: string; count: number }>
  }
  tasks: {
    created: Array<{ id: string; title: string; priority?: string; status?: string }>
    completed: Array<{ id: string; title: string; priority?: string; completedAt?: string }>
  }
}

function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// Parse a date-only "YYYY-MM-DD" string as LOCAL midnight. `new Date(str)`
// treats it as UTC midnight, which shifts the calendar day backwards in
// every timezone west of UTC (the Americas) — the week strip and selection
// then render one day early.

export default function Digest() {
  const [date, setDate] = useState<Date>(() => new Date())
  const [data, setData] = useState<DigestData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    authFetch(`${API_BASE}/daily-summary?date=${toISODate(date)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error('Failed to load digest')
        const json = await r.json()
        if (!cancelled) setData(json.data || null)
      })
      .catch((e) => { if (!cancelled) setError(e.message || 'Failed to load digest') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [date])

  const [week, setWeek] = useState<Array<{ date: string; messageCount: number; tasksCompleted: number }>>([])

  useEffect(() => {
    let cancelled = false
    authFetch(`${API_BASE}/daily-summary/week`)
      .then(async (r) => {
        if (!r.ok) return
        const json = await r.json()
        if (!cancelled && Array.isArray(json.data)) setWeek(json.data)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])

  const shiftDay = (delta: number) => {
    setDate((prev) => {
      const next = new Date(prev)
      next.setDate(next.getDate() + delta)
      return next
    })
  }

  const isToday = toISODate(date) === toISODate(new Date())
  const dateLabel = date.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })

  return (
    <div className="max-w-4xl">
      <SignalHero
        eyebrow="daily closeout"
        title="A daily brief, not another inbox."
        description="The digest compresses a day of passive message intake into the few senders, deadlines and completed actions that deserve attention."
        accent="amber"
        stats={[
          { label: 'messages', value: data?.stats.totalMessages ?? '—', tone: 'blue' },
          { label: 'contacts', value: data?.stats.totalSenders ?? '—', tone: 'green' },
          { label: 'created', value: data?.stats.tasksCreated ?? '—', tone: 'violet' },
          { label: 'completed', value: data?.stats.tasksCompleted ?? '—', tone: 'amber' },
        ]}
        action={(
          <div className="flex items-center gap-2">
            <button onClick={() => shiftDay(-1)} className="px-2.5 py-2 rounded-xl bg-white/10 border border-white/15 text-xs font-semibold text-white hover:bg-white/15 transition-colors" aria-label="Previous day">&larr;</button>
            {!isToday && (
              <button onClick={() => setDate(new Date())} className="px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-xs font-semibold text-white hover:bg-white/15 transition-colors">Today</button>
            )}
            <button onClick={() => shiftDay(1)} disabled={isToday} className="px-2.5 py-2 rounded-xl bg-white/10 border border-white/15 text-xs font-semibold text-white hover:bg-white/15 transition-colors disabled:opacity-40" aria-label="Next day">&rarr;</button>
          </div>
        )}
      />
      <p className="signal-page-date">{dateLabel}</p>

      {loading && <p className="text-sm text-[var(--text-muted)]">Loading…</p>}
      {error && <p className="text-sm text-red-500">{error}</p>}

      {!loading && !error && data && (
        <div className="space-y-6">
          <div className="notion-card p-5">
            <p className="text-[15px] leading-relaxed text-[var(--text-primary)]">{data.narrative}</p>
          </div>

          {data.highlights?.length > 0 && (
            <div>
              <h2 className="text-sm font-medium text-[var(--text-secondary)] mb-2">Highlights</h2>
              <div className="flex flex-wrap gap-2">
                {data.highlights.map((h, i) => (
                  <span key={i} className="px-3 py-1.5 text-sm rounded-full bg-[var(--bg-surface-soft)] text-[var(--text-primary)] border border-[var(--border-subtle)]">{h}</span>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="notion-card p-4"><p className="text-2xl font-semibold text-[var(--text-primary)]">{data.stats.totalMessages}</p><p className="text-xs text-[var(--text-muted)]">messages</p></div>
            <div className="notion-card p-4"><p className="text-2xl font-semibold text-[var(--text-primary)]">{data.stats.totalSenders}</p><p className="text-xs text-[var(--text-muted)]">contacts</p></div>
            <div className="notion-card p-4"><p className="text-2xl font-semibold text-[var(--text-primary)]">{data.stats.tasksCreated}</p><p className="text-xs text-[var(--text-muted)]">tasks created</p></div>
            <div className="notion-card p-4"><p className="text-2xl font-semibold text-[var(--text-primary)]">{data.stats.tasksCompleted}</p><p className="text-xs text-[var(--text-muted)]">completed</p></div>
          </div>

          {week.length > 0 && (
            <div>
              <h2 className="text-sm font-medium text-[var(--text-secondary)] mb-2">This week</h2>
              <div className="flex items-stretch gap-1.5 h-20">
                {[...week].reverse().map((d) => {
                  const dayDate = parseLocalDate(d.date)
                  const isSelected = toISODate(dayDate) === toISODate(date)
                  const max = Math.max(...week.map((w) => w.messageCount), 1)
                  const heightPx = Math.max(4, Math.round((d.messageCount / max) * 56))
                  return (
                    <button
                      key={d.date}
                      onClick={() => setDate(dayDate)}
                      className="flex-1 h-full flex flex-col items-center justify-end gap-1 group"
                      title={`${dayDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}: ${d.messageCount} messages, ${d.tasksCompleted} tasks completed`}
                    >
                      <div
                        className={`w-full rounded-sm transition-colors ${isSelected ? 'bg-indigo-500' : 'bg-indigo-200 dark:bg-indigo-900 group-hover:bg-indigo-300 dark:group-hover:bg-indigo-800'}`}
                        style={{ height: `${heightPx}px` }}
                      />
                      <span className={`text-[10px] ${isSelected ? 'text-[var(--text-primary)] font-medium' : 'text-[var(--text-muted)]'}`}>
                        {dayDate.toLocaleDateString(undefined, { weekday: 'narrow' })}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {data.stats.topSenders?.length > 0 && (
            <div>
              <h2 className="text-sm font-medium text-[var(--text-secondary)] mb-2">Most active contacts</h2>
              <div className="space-y-1.5">
                {data.stats.topSenders.slice(0, 5).map((s) => (
                  <div key={s.sender} className="flex items-center justify-between text-sm py-1.5 px-3 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                    <span className="text-[var(--text-primary)]">{s.sender}</span>
                    <span className="text-[var(--text-muted)]">{s.count}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {data.tasks?.created?.length > 0 && (
            <div>
              <h2 className="text-sm font-medium text-[var(--text-secondary)] mb-2">Tasks created</h2>
              <ul className="space-y-1">
                {data.tasks.created.map((t) => (
                  <li key={t.id} className="text-sm text-[var(--text-primary)] py-1 px-3 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                    {t.title}{t.priority ? <span className="ml-2 text-xs text-[var(--text-muted)]">({t.priority})</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {data.tasks?.completed?.length > 0 && (
            <div>
              <h2 className="text-sm font-medium text-[var(--text-secondary)] mb-2">Tasks completed</h2>
              <ul className="space-y-1">
                {data.tasks.completed.map((t) => (
                  <li key={t.id} className="text-sm text-[var(--text-primary)] py-1 px-3 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] line-through opacity-70">
                    {t.title}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
