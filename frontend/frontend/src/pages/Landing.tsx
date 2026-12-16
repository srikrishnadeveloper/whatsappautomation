/**
 * Public landing page — what incubation reviewers and first-time visitors see.
 * Authenticated users are bounced straight into the app.
 */

import { useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { MessageSquare, Sparkles, Calendar, Search, Bell, Shield, ArrowRight, CheckCircle2 } from 'lucide-react';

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
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow">
            <span className="text-white font-bold">M</span>
          </div>
          <span className="font-semibold text-lg">Mindline</span>
        </div>
        <Link
          to="/login"
          className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 transition-colors"
        >
          Sign in
        </Link>
      </nav>

      {/* Hero */}
      <section className="max-w-3xl mx-auto text-center px-5 pt-14 pb-16">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-900/30 text-indigo-700 dark:text-indigo-300 text-xs font-medium mb-6">
          <Sparkles className="w-3.5 h-3.5" />
          AI-powered, privacy-first
        </div>
        <h1 className="text-4xl sm:text-5xl font-bold leading-tight mb-5">
          Your WhatsApp messages,<br />
          <span className="bg-gradient-to-r from-indigo-500 to-purple-600 bg-clip-text text-transparent">
            turned into action
          </span>
        </h1>
        <p className="text-lg text-[var(--text-secondary)] max-w-xl mx-auto mb-8">
          Mindline reads what matters in your WhatsApp and Gmail, extracts tasks and deadlines
          with AI, and gives you daily digests and natural-language search — while your data
          stays encrypted and yours.
        </p>
        <Link
          to="/login"
          className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-indigo-600 text-white font-semibold hover:bg-indigo-700 transition-colors shadow-lg shadow-indigo-600/20"
        >
          Get started with Google
          <ArrowRight className="w-4 h-4" />
        </Link>
      </section>

      {/* Product preview — real screenshots from the running app */}
      <section className="max-w-5xl mx-auto px-5 pb-16">
        <div className="rounded-2xl border border-[var(--border-light)] bg-[var(--bg-secondary)] shadow-xl overflow-hidden">
          <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-[var(--border-light)]">
            <span className="w-2.5 h-2.5 rounded-full bg-red-400" />
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
            <span className="w-2.5 h-2.5 rounded-full bg-green-400" />
            <span className="ml-3 text-xs text-[var(--text-muted)]">Mindline — action items extracted from real chats</span>
          </div>
          <img
            src="/images/landing-tasks.webp"
            alt="Mindline action items view — tasks extracted from WhatsApp messages, grouped by priority with deadlines and tags"
            className="w-full block"
            loading="lazy"
          />
        </div>
        <div className="grid sm:grid-cols-2 gap-4 mt-4">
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

      {/* Features */}
      <section className="max-w-5xl mx-auto px-5 pb-16">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[
            {
              icon: MessageSquare,
              title: 'Automatic task extraction',
              body: 'A self-trained classifier (96%+ accuracy) reads incoming messages and pulls out tasks, deadlines and priorities — no manual copying.',
            },
            {
              icon: Calendar,
              title: 'Daily digest & calendar',
              body: 'A morning summary of what changed, plus a calendar view of everything due. Export to your calendar app with one tap.',
            },
            {
              icon: Search,
              title: 'Natural-language search',
              body: 'Ask "what did Priya say about the internship?" and get answers over your own messages, powered by Gemini.',
            },
            {
              icon: Bell,
              title: 'Deadline reminders',
              body: 'Browser reminders before things are due — so nothing living in a chat thread slips past you.',
            },
            {
              icon: Shield,
              title: 'Privacy by design',
              body: 'Message content encrypted at rest, PII redacted before AI processing, per-user isolation. Your data never trains anything.',
            },
            {
              icon: CheckCircle2,
              title: 'Gmail integration',
              body: 'The same extraction pipeline runs over your inbox — action items from email and chat in one place.',
            },
            {
              icon: MessageSquare,
              title: 'WhatsApp-native commands',
              body: 'Message yourself "task buy milk tomorrow", "done groceries", "snooze report next week" or "tasks" — capture, complete and defer your list without leaving WhatsApp. Recurring tasks reschedule themselves.',
            },
            {
              icon: Bell,
              title: 'Morning digest on WhatsApp',
              body: 'Start the day with a brief self-chat summary of what\'s due today and what\'s overdue — sent only when there\'s something worth saying.',
            },
          ].map(({ icon: Icon, title, body }) => (
            <div
              key={title}
              className="p-5 rounded-2xl border border-[var(--border-light)] bg-[var(--bg-secondary)] hover:shadow-md transition-shadow"
            >
              <div className="w-9 h-9 rounded-lg bg-indigo-100 dark:bg-indigo-900/40 flex items-center justify-center mb-3">
                <Icon className="w-[18px] h-[18px] text-indigo-600 dark:text-indigo-400" />
              </div>
              <h3 className="font-semibold mb-1.5 text-sm">{title}</h3>
              <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{body}</p>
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
              <div className="w-7 h-7 rounded-full bg-indigo-600 text-white text-sm font-bold flex items-center justify-center shrink-0">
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
        <div className="rounded-3xl bg-gradient-to-br from-indigo-500 to-purple-600 p-10 text-white">
          <h2 className="text-2xl font-bold mb-3">Stop losing tasks in chat threads</h2>
          <p className="text-indigo-100 mb-6 text-sm">Free while in beta — built by a student, for people drowning in messages.</p>
          <Link
            to="/login"
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-white text-indigo-700 font-semibold hover:bg-indigo-50 transition-colors"
          >
            Try Mindline now
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>
        <p className="text-xs text-[var(--text-muted)] mt-8">
          Mindline — WhatsApp &amp; Gmail AI assistant
        </p>
      </section>
    </div>
  );
}
