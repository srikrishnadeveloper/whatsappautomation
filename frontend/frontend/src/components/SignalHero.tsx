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
  footer?: ReactNode
}

const ACCENT_CLASS = {
  green: 'signal-accent-green',
  blue: 'signal-accent-blue',
  violet: 'signal-accent-violet',
  amber: 'signal-accent-amber',
}

export function SignalHero({ eyebrow, title, description, accent = 'green', stats = [], action, footer }: SignalHeroProps) {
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
          {footer && <div className="signal-hero-footer">{footer}</div>}
        </div>
      </div>
    </section>
  )
}
