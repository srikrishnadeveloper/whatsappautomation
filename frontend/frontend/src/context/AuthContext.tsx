/**
 * Authentication Context - Supabase Version with Google OAuth
 * Manages user authentication state using Supabase Auth
 * Supports only Google Sign-In (with Gmail scopes)
 */

import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { supabase, supabaseUrl } from '../config/supabase';
import { Session, User as SupabaseUser } from '@supabase/supabase-js';
import { API_BASE } from '../services/api';

interface User {
  id: string;
  email: string;
  fullName: string;
  avatarUrl?: string;
  provider?: string;
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  isLoading: boolean;
  error: string | null;
  loginWithGoogle: () => Promise<boolean>;
  logout: () => Promise<void>;
  getIdToken: () => Promise<string | null>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

// Google OAuth tokens are powerful bearer credentials. Keep retry copies only in
// memory so a persistent XSS artifact or another browser user cannot recover a
// Gmail refresh token from localStorage after logout/browser restart.
interface CachedGmailTokens {
  accessToken: string;
  refreshToken: string | null;
  googleEmail: string | null;
  savedAt: number;
}

const gmailMemoryCache = new Map<string, CachedGmailTokens>();

/** Remove tokens persisted by older versions of the app. */
function purgeLegacyGmailTokenStorage() {
  try {
    Object.keys(localStorage)
      .filter(key => key.startsWith('ml_gmail_tokens_'))
      .forEach(key => localStorage.removeItem(key));
  } catch { /* best-effort privacy cleanup */ }
}

/** Queue Google OAuth tokens in memory while a backend save is pending. */
function cacheGmailTokens(userId: string, tokens: CachedGmailTokens) {
  gmailMemoryCache.set(userId, { ...tokens });
}

/** Read queued Google tokens for a user. */
export function readCachedGmailTokens(userId: string): CachedGmailTokens | null {
  const cached = gmailMemoryCache.get(userId);
  return cached ? { ...cached } : null;
}

/** Remove queued tokens after successful backend save or on disconnect. */
export function clearCachedGmailTokens(userId: string) {
  gmailMemoryCache.delete(userId);
}

function mapSupabaseUser(sbUser: SupabaseUser): User {
  return {
    id: sbUser.id,
    email: sbUser.email || '',
    fullName: sbUser.user_metadata?.full_name || sbUser.user_metadata?.name || '',
    avatarUrl: sbUser.user_metadata?.avatar_url || sbUser.user_metadata?.picture,
    provider: sbUser.app_metadata?.provider || 'google',
  };
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // ── Gmail token persistence ──────────────────────────────────────────────

  /**
   * Push Gmail tokens to the backend.
   * Accepts either a fresh Supabase Session (has provider_token) or a
   * CachedGmailTokens object read from the memory-only retry queue.
   * ALWAYS writes to memory while a backend save is pending.
   */
  const saveProviderTokens = useCallback(async (
    sessionOrCached: Session | CachedGmailTokens,
    supabaseAccessToken?: string,
    explicitUserId?: string
  ) => {
    let bearerToken: string;
    let payload: { accessToken: string; refreshToken: string | null; googleEmail: string | null; expiresIn: number };
    let userId: string | undefined;

    if ('provider_token' in sessionOrCached) {
      // Full Supabase Session object
      if (!sessionOrCached.provider_token) return;
      bearerToken = sessionOrCached.access_token;
      userId = sessionOrCached.user?.id;
      payload = {
        accessToken: sessionOrCached.provider_token,
        refreshToken: sessionOrCached.provider_refresh_token || null,
        googleEmail: sessionOrCached.user?.email || null,
        expiresIn: 3600,
      };
      // 1️⃣ Queue in memory while backend availability is uncertain
      if (userId) {
        cacheGmailTokens(userId, {
          accessToken: sessionOrCached.provider_token,
          refreshToken: sessionOrCached.provider_refresh_token || null,
          googleEmail: sessionOrCached.user?.email || null,
          savedAt: Date.now(),
        });
      }
    } else {
      // CachedGmailTokens from memory — need a Supabase bearer token
      if (!supabaseAccessToken) return;
      bearerToken = supabaseAccessToken;
      userId = explicitUserId; // passed from call site where userId is known
      payload = { ...(sessionOrCached as CachedGmailTokens), expiresIn: 3600 };
    }

    // 2️⃣ Try to persist to backend (idempotent upsert)
    try {
      const res = await fetch(`${API_BASE}/gmail/save-tokens`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${bearerToken}`,
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        console.log('Gmail tokens saved to backend');
        // 3️⃣ Clear the in-memory queue — backend is now the canonical encrypted store
        if (userId) clearCachedGmailTokens(userId);
      }
    } catch {
      // Backend offline — tokens remain queued in memory and retry on auth events
      console.warn('Backend offline — Gmail tokens queued in memory for retry');
    }
  }, []);

  // Listen for auth state changes
  useEffect(() => {
    purgeLegacyGmailTokenStorage();

    // Get initial session
    supabase.auth.getSession().then(({ data: { session: currentSession } }) => {
      if (currentSession?.user) {
        setSession(currentSession);
        setUser(mapSupabaseUser(currentSession.user));
        if (currentSession.provider_token) {
          // Fresh Google token available (just redirected from OAuth) — save it
          saveProviderTokens(currentSession);
        } else {
          // No provider_token in current Supabase session — retry any queued in-memory tokens
          const cached = readCachedGmailTokens(currentSession.user.id);
          if (cached) {
            console.log('📧 Retrying queued Gmail token save...');
            saveProviderTokens(cached, currentSession.access_token, currentSession.user.id);
          }
        }
      }
      setLoading(false);
    });

    // Subscribe to auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, newSession) => {
        if (newSession?.user) {
          setSession(newSession);
          setUser(mapSupabaseUser(newSession.user));
          if (newSession.provider_token && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) {
            // Fresh Google token from OAuth redirect — save it
            saveProviderTokens(newSession);
          } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
            // Retry in-memory tokens on every sign-in / token refresh
            const cached = readCachedGmailTokens(newSession.user.id);
            if (cached) {
              console.log('📧 Retrying queued Gmail token save on auth event...');
              saveProviderTokens(cached, newSession.access_token, newSession.user.id);
            }
          }
        } else {
          setSession(null);
          setUser(null);
        }
        setLoading(false);
      }
    );

    return () => subscription.unsubscribe();
  }, [saveProviderTokens]);

  // Login with Google OAuth (includes Gmail read scope)
  const loginWithGoogle = useCallback(async (): Promise<boolean> => {
    setError(null);
    setLoading(true);
    
    try {
      // Preflight the auth provider before redirecting: signInWithOAuth only
      // performs window.location.assign — it never fetches, so a dead or
      // paused Supabase project (verified 2026-12-24: the project subdomain
      // returns NXDOMAIN for every visitor) carries the user onto a browser
      // error page with zero explanation and no way back short of the back
      // button. A bounded health probe fails honestly in-place instead.
      if (supabaseUrl) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          await fetch(`${supabaseUrl}/auth/v1/health`, { signal: controller.signal, mode: 'no-cors' });
        } catch {
          clearTimeout(timer);
          throw new Error('Sign-in is temporarily unavailable — the authentication service is unreachable. Please try again in a little while.');
        }
        clearTimeout(timer);
      }

      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
          scopes: 'openid email profile https://www.googleapis.com/auth/gmail.readonly',
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          },
        },
      });

      if (oauthError) throw oauthError;

      // OAuth redirects the browser — no need to set state here
      // The onAuthStateChange listener will handle it after redirect
      return true;
    } catch (e: any) {
      console.error('Google login error:', e);
      setError(e.message || 'Google sign-in failed');
      setLoading(false);
      return false;
    }
  }, []);


  // Logout function
  const logout = useCallback(async () => {
    try {
      // Notify backend
      if (session?.access_token) {
        try {
          await fetch(`${API_BASE}/auth/logout`, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${session.access_token}`
            }
          });
        } catch (e) {
          console.error('Backend logout failed:', e);
        }
      }
      
      await supabase.auth.signOut();
      setUser(null);
      setSession(null);
    } catch (e) {
      console.error('Logout error:', e);
    }
  }, [session]);

  // Get access token for API calls
  const getIdToken = useCallback(async (): Promise<string | null> => {
    if (session?.access_token) {
      // Check if token is expired and refresh if needed
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token || null;
    }
    return null;
  }, [session]);

  const clearError = useCallback(() => setError(null), []);

  // Sign out when any API call reports the session as expired/revoked
  // server-side. Without this, an expired-beyond-refresh session leaves the
  // app in a broken state where every request silently 401s.
  useEffect(() => {
    const onExpired = () => {
      console.warn('Session expired — signing out');
      logout();
    };
    window.addEventListener('auth:expired', onExpired);
    return () => window.removeEventListener('auth:expired', onExpired);
  }, [logout]);

  const value = {
    user,
    session,
    loading,
    isLoading: loading,
    error,
    loginWithGoogle,
    logout,
    getIdToken,
    clearError
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

// Helper hook to get auth headers for API calls
export function useAuthHeaders() {
  const { session } = useAuth();
  const [headers, setHeaders] = useState<Record<string, string>>({});

  useEffect(() => {
    const getHeaders = async () => {
      if (session?.access_token) {
        // Refresh if needed
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        setHeaders(token ? { 'Authorization': `Bearer ${token}` } : {});
      } else {
        setHeaders({});
      }
    };
    getHeaders();
  }, [session]);

  return headers;
}
