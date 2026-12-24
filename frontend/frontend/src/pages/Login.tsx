/**
 * Login Page - Google Sign-In only
 */

import { useState, type ReactNode } from 'react';
import { useAuth } from '../context/AuthContext';
import { Loader2, ShieldCheck, MessageSquare, CheckSquare, EyeOff } from 'lucide-react';
import { SignalHero } from '../components/SignalHero';

const PROOF_POINTS = [
  { icon: EyeOff, label: 'Passive ingestion', copy: 'Messages are processed without sending blue ticks or clearing unread state.' },
  { icon: MessageSquare, label: 'Unified intake', copy: 'WhatsApp and Gmail evidence land in one inbox.' },
  { icon: CheckSquare, label: 'Action extraction', copy: 'Deadlines and commitments become inspectable tasks.' },
  { icon: ShieldCheck, label: 'Privacy boundary', copy: 'Private-contact and export controls stay in Settings.' },
]

function LoginFrame({ children }: { children: ReactNode }) {
  return (
    <main className="min-h-screen bg-[var(--bg-primary)] px-4 py-8 flex items-center justify-center">
      <div className="w-full max-w-5xl grid lg:grid-cols-[minmax(0,1fr)_350px] gap-5 items-start">
        <SignalHero
          eyebrow="Mindline sign in"
          title="Turn messages into clear next actions."
          description="Mindline classifies messages, extracts deadlines and searches evidence without marking WhatsApp chats as read."
          accent="green"
          footer={(
            <div className="grid sm:grid-cols-2 gap-3">
              {PROOF_POINTS.map((point) => (
                <div key={point.label} className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-[var(--accent-light)] flex items-center justify-center shrink-0">
                    <point.icon className="w-4 h-4 text-[var(--accent-primary)]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--text-primary)]">{point.label}</p>
                    <p className="text-xs text-[var(--text-muted)] leading-relaxed mt-0.5">{point.copy}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        />
        <div className="soft-card bg-[var(--bg-surface)] p-6 flex flex-col justify-center">
          {children}
        </div>
      </div>
    </main>
  )
}

export default function Login() {
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const { loginWithGoogle, error: authError, clearError } = useAuth();

  const handleGoogleLogin = async () => {
    clearError();
    setIsGoogleLoading(true);
    await loginWithGoogle();
    // OAuth redirects the browser — reset loading after timeout in case of failure
    setTimeout(() => setIsGoogleLoading(false), 5000);
  };

  // Demo mode must never send reviewers into the real OAuth flow — the demo
  // backend has no real Supabase project behind it, so Google sign-in
  // dead-ends on a placeholder domain. Offer a direct entrance instead.
  if (import.meta.env.VITE_DEMO_BYPASS === '1') {
    return (
      <LoginFrame>
        <p className="text-xs font-semibold text-[var(--accent-primary)]">Demo workspace</p>
        <h1 className="text-2xl font-extrabold tracking-tight text-[var(--text-primary)] mt-2">Enter the Mindline demo</h1>
        <p className="text-sm text-[var(--text-secondary)] mt-2 leading-relaxed">
          The demo workspace is already linked and seeded with realistic messages — no real Google or WhatsApp account is required.
        </p>
        <a
          href="/"
          className="mt-6 inline-flex w-full items-center justify-center py-3 px-4 bg-[var(--accent-primary)] text-white rounded-xl font-semibold text-sm hover:bg-[var(--accent-hover)] transition-colors shadow-sm"
        >
          Open the demo workspace
        </a>
        <p className="text-center text-[11px] text-[var(--text-muted)] mt-3">Passive-read proof included</p>
      </LoginFrame>
    );
  }

  return (
    <LoginFrame>
      <p className="text-xs font-semibold text-[var(--accent-primary)]">Private workspace</p>
      <h1 className="text-2xl font-extrabold tracking-tight text-[var(--text-primary)] mt-2">Welcome to Mindline</h1>
      <p className="text-sm text-[var(--text-secondary)] mt-2 leading-relaxed">Connect Google to start routing WhatsApp and Gmail into action.</p>

      {authError && (
        <div className="mt-4 p-3 text-sm text-red-600 bg-red-50 dark:bg-red-900/20 rounded-lg">
          {authError}
        </div>
      )}

      <button
        onClick={handleGoogleLogin}
        disabled={isGoogleLoading}
        className="mt-6 w-full py-3 px-4 bg-white dark:bg-gray-800 border border-[var(--border-medium)] rounded-xl font-semibold text-sm hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 flex items-center justify-center gap-3 transition-colors shadow-sm"
      >
        {isGoogleLoading ? (
          <Loader2 className="w-4 h-4 animate-spin" />
        ) : (
          <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24">
            <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/>
            <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
            <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
            <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
          </svg>
        )}
        <span>{isGoogleLoading ? 'Connecting…' : 'Continue with Google'}</span>
      </button>

      <p className="text-center text-xs text-[var(--text-muted)] mt-4">
        By continuing, you agree to connect your Google account to Mindline.
      </p>
    
      <div className="mt-5 pt-4 border-t border-[var(--border-subtle)] text-center">
        <button
          type="button"
          onClick={() => {
            try { localStorage.setItem('mindline.browser-demo.active', '1') } catch {}
            window.location.href = '/dashboard'
          }}
          className="text-xs text-[var(--text-muted)] hover:text-[var(--text-secondary)] underline underline-offset-2 transition-colors"
        >
          Just looking? Explore the browser-local demo — no account needed
        </button>
      </div>
    </LoginFrame>
  );
}
