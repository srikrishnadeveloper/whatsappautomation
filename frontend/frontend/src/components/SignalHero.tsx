import type { ReactNode } from 'react'
import clsx from 'clsx'

interface SignalStat {
  label: string
  value: ReactNode
  tone?: 'green' | 'blue' | 'violet' | 'amber'
}

interface SignalHeroProps {
  eyebrow: string
  title: string
  description: string
  accent?: 'green' | 'blue' | 'violet' | 'amber'
  stats?: SignalStat[]
  action?: ReactNode
}

const ACCENT_CLASS = {
  green: 'signal-accent-green',
  blue: 'signal-accent-blue',
  violet: 'signal-accent-violet',
  amber: 'signal-accent-amber',
}

export function SignalHero({ eyebrow, title, description, accent = 'green', stats = [], action }: SignalHeroProps) {
  return (
    <section className={clsx('signal-hero', ACCENT_CLASS[accent])} aria-label={`${title} overview`}>
      <div className="signal-hero-grid">
        <div className="signal-hero-copy">
          <div className="signal-eyebrow">
            <span className="signal-eyebrow-dot" aria-hidden="true" />
            {eyebrow}
          </div>
          <div className="signal-hero-title-row">
            <div>
              <h1>{title}</h1>
              <p>{description}</p>
            </div>
            {action && <div className="signal-hero-action">{action}</div>}
          </div>
          {stats.length > 0 && (
            <div className="signal-hero-stats">
              {stats.map((stat) => (
                <div key={stat.label} className={clsx('signal-stat', stat.tone && `signal-stat-${stat.tone}`)}>
                  <strong>{stat.value}</strong>
                  <span>{stat.label}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="signal-flow" aria-label="Messages are passively ingested, classified and routed into action">
          <div className="signal-flow-label">passive route</div>
          <svg viewBox="0 0 310 132" role="img" aria-hidden="true" className="signal-flow-svg">
            <path d="M58 39 C108 39 114 66 157 66" />
            <path d="M58 95 C108 95 114 66 157 66" />
            <path d="M202 66 C235 66 238 66 268 66" />
          </svg>
          <div className="signal-source signal-source-wa">WA</div>
          <div className="signal-source signal-source-mail">GM</div>
          <div className="signal-core">
            <span>AI</span>
            <small>classify</small>
          </div>
          <div className="signal-output">
            <span>ACT</span>
            <small>action</small>
          </div>
        </div>
      </div>
    </section>
  )
}
