import { useEffect, useState } from 'react'
import { API_BASE, authFetch } from '../services/api'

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
    <div className="max-w-2xl">
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-xl font-semibold text-[var(--text-primary)]">Daily Digest</h1>
        <div className="flex items-center gap-2">
          <button onClick={() => shiftDay(-1)} className="notion-btn text-sm" aria-label="Previous day">&larr;</button>
          {!isToday && (
            <button onClick={() => setDate(new Date())} className="notion-btn text-sm">Today</button>
          )}
          <button onClick={() => shiftDay(1)} disabled={isToday} className="notion-btn text-sm disabled:opacity-40" aria-label="Next day">&rarr;</button>
        </div>
      </div>
      <p className="text-sm text-[var(--text-muted)] mb-5">{dateLabel}</p>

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
