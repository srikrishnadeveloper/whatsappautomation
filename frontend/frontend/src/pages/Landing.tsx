/**
 * Public landing page — what incubation reviewers and first-time visitors see.
 * Authenticated users are bounced straight into the app.
 */

import { useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { MessageSquare, Calendar, Search, Bell, Shield, ArrowRight } from 'lucide-react';
import { SignalHero } from '../components/SignalHero';

export default function Landing() {
  const { user, isLoading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isLoading && user) {
      navigate('/', { replace: true });
    }
  }, [user, isLoading, navigate]);

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)]">
      {/* Nav */}
      <nav className="max-w-5xl mx-auto flex items-center justify-between px-5 py-5">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[var(--accent-primary)] border border-[var(--accent-primary)] flex items-center justify-center shadow">
            <span className="text-white font-bold">M</span>
          </div>
          <span className="font-semibold text-lg">Mindline</span>
        </div>
        <Link
          to="/login"
          className="px-4 py-2 text-sm font-medium rounded-lg bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-hover)] transition-colors"
        >
          Sign in
        </Link>
      </nav>

      <main>
      {/* Hero */}
      <section className="max-w-5xl mx-auto px-5 pt-10 pb-12">
        <SignalHero
          eyebrow="privacy-first message tasks"
          title="Turn unread messages into clear next actions."
          description="Mindline processes WhatsApp and Gmail, extracts commitments, and organizes deadlines, digests and evidence-backed search without marking WhatsApp chats as read."
          accent="green"
          action={(
            <div className="signal-hero-cta">
              <Link
                to="/login"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[var(--accent-primary)] text-white text-sm font-semibold hover:bg-[var(--accent-hover)] transition-colors"
              >
                Get started
                <ArrowRight className="w-4 h-4" />
              </Link>
              <button
                type="button"
                onClick={() => {
                  try { localStorage.setItem('mindline.browser-demo.active', '1') } catch {}
                  window.location.href = '/dashboard'
                }}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-[var(--border-medium)] text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] transition-colors"
              >
                Explore the browser-local demo
              </button>
            </div>
          )}
        />
      </section>

      {/* Product preview — real screenshots from the running app */}
      <section className="max-w-5xl mx-auto px-5 pb-16">
        <figure className="rounded-2xl border border-[var(--border-light)] bg-[var(--bg-secondary)] shadow-sm overflow-hidden">
          <picture>
            <source media="(max-width: 639px)" srcSet="/images/landing-mobile-tasks.webp" />
            <img
              src="/images/landing-tasks.webp"
              alt="Mindline action items view — tasks extracted from WhatsApp messages, grouped by priority with deadlines and tags"
              className="w-full block"
              loading="lazy"
            />
          </picture>
          <figcaption className="text-xs text-[var(--text-muted)] px-4 py-2.5 border-t border-[var(--border-light)]">
            Action items extracted from real chats
          </figcaption>
        </figure>
        <div className="hidden sm:grid sm:grid-cols-2 gap-4 mt-4">
          {[
            {
              src: '/images/landing-digest.webp',
              alt: 'Mindline daily digest — morning summary of messages, tasks created, and most active contacts',
              label: 'The morning digest',
            },
            {
              src: '/images/landing-analytics.webp',
              alt: 'Mindline analytics — message trends, classification breakdown, and task completion metrics',
              label: 'Trends and analytics',
            },
          ].map(({ src, alt, label }) => (
            <figure key={src} className="rounded-2xl border border-[var(--border-light)] bg-[var(--bg-secondary)] overflow-hidden">
              <img src={src} alt={alt} className="w-full block" loading="lazy" />
              <figcaption className="text-xs text-[var(--text-muted)] px-4 py-2.5 border-t border-[var(--border-light)]">{label}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      {/* Capabilities */}
      <section className="max-w-3xl mx-auto px-5 pb-16" aria-labelledby="capabilities-heading">
        <h2 id="capabilities-heading" className="sr-only">Capabilities</h2>
        <div className="rounded-2xl border border-[var(--border-light)] bg-[var(--bg-secondary)] overflow-hidden">
          {[
            {
              icon: MessageSquare,
              title: 'Automatic task extraction',
              body: 'A hybrid rules, local-model and Gemini pipeline pulls tasks, deadlines and priorities out of incoming WhatsApp and Gmail messages.',
            },
            {
              icon: Calendar,
              title: 'Digest, calendar and reminders',
              body: 'A concise morning summary, a calendar of upcoming deadlines and browser reminders keep commitments visible without another inbox to manage.',
            },
            {
              icon: Search,
              title: 'Evidence-backed search',
              body: 'Ask natural-language questions and inspect the original message evidence behind each answer.',
            },
            {
              icon: Shield,
              title: 'Privacy controls before classification',
              body: 'Private contacts are excluded before AI processing, storage encryption is available when configured, and exports redact sensitive identifiers.',
            },
            {
              icon: Bell,
              title: 'WhatsApp-native control',
              body: 'Message yourself to capture, complete, snooze or review tasks — and receive the morning digest only when there is something worth saying.',
            },
          ].map(({ icon: Icon, title, body }, index, items) => (
            <div
              key={title}
              className={`flex gap-4 p-5 ${index < items.length - 1 ? 'border-b border-[var(--border-light)]' : ''}`}
            >
              <div className="w-9 h-9 rounded-lg bg-[var(--accent-light)] flex items-center justify-center shrink-0">
                <Icon className="w-[18px] h-[18px] text-[var(--accent-primary)]" />
              </div>
              <div>
                <h3 className="font-semibold mb-1 text-sm">{title}</h3>
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="max-w-3xl mx-auto px-5 pb-16 text-center">
        <h2 className="text-2xl font-bold mb-8">Up and running in two minutes</h2>
        <div className="grid sm:grid-cols-3 gap-6 text-left">
          {[
            ['1', 'Sign in with Google', 'One tap — no passwords to remember or verify.'],
            ['2', 'Link WhatsApp', 'Scan a QR code, exactly like WhatsApp Web.'],
            ['3', 'Watch tasks appear', 'Messages classify in the background within seconds.'],
          ].map(([step, title, body]) => (
            <div key={step} className="flex gap-3">
              <div className="w-7 h-7 rounded-full bg-[var(--accent-primary)] text-white text-sm font-bold flex items-center justify-center shrink-0">
                {step}
              </div>
              <div>
                <h3 className="font-semibold text-sm mb-1">{title}</h3>
                <p className="text-sm text-[var(--text-secondary)]">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Footer CTA */}
      <section className="max-w-3xl mx-auto px-5 pb-20 text-center">
        <div className="rounded-3xl bg-[var(--accent-light)] border border-emerald-200/70 p-10 text-[var(--text-primary)] shadow-sm">
          <h2 className="text-2xl font-bold mb-3">Stop losing tasks in chat threads</h2>
          <p className="text-[var(--text-secondary)] mb-6 text-sm">Free while in beta — built by a student, for people drowning in messages.</p>
          <Link
            to="/login"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[var(--accent-primary)] text-white font-semibold hover:bg-[var(--accent-hover)] transition-colors"
          >
            Try Mindline now
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
        <p className="text-xs text-[var(--text-muted)] mt-8">
          Mindline — WhatsApp &amp; Gmail AI assistant
        </p>
      </section>
      </main>
    </div>
  );
}
