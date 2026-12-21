/**
 * Supabase Auth Routes
 * Registration, login, token verification, profile management
 */

import { Router, Request, Response } from 'express';
import { getSupabaseClient, createAuthenticatedClient, supabaseAdmin, hasSupabaseCredentials, hasSupabaseServiceRole } from '../config/supabase';
import { requireAuth } from '../middleware/auth-supabase';
import rateLimit from 'express-rate-limit';
import { deleteAuthUserAccount, deleteUserOwnedData } from '../services/account-deletion';
import { getSessionOwner, logoutWhatsApp, clearLocalWhatsAppArtifacts } from '../services/whatsapp-integrated';

const router = Router();

function isNonEmptyString(value: unknown, maxLength = 1000): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}


export function registrationAllowed(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  const allowlist = (process.env.ALLOWED_REGISTRATION_EMAILS || '')
    .split(',')
    .map(v => v.trim().toLowerCase())
    .filter(Boolean);
  if (allowlist.length) return allowlist.includes(normalized);
  const flag = (process.env.ALLOW_REGISTRATION || '').trim().toLowerCase();
  return flag === '1' || flag === 'true' || flag === 'yes';
}

// Credential endpoints are high-value abuse targets even though Supabase performs
// the actual password verification. Keep attempts tight independent of the broad
// API limiter so account enumeration/registration spam cannot burst at 1000/min.
const credentialLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: true, message: 'Too many authentication attempts. Please try again later.' },
});

// POST /api/auth/register — Create new user (auto-confirmed, seamless login)
router.post('/register', credentialLimiter, async (req: Request, res: Response) => {
  try {
    if (!hasSupabaseCredentials()) {
      return res.status(503).json({ error: true, message: 'Auth service not configured' });
    }

    const { email, password, fullName } = req.body;
    if (!isNonEmptyString(email, 254) || !isNonEmptyString(password, 500) || (fullName !== undefined && typeof fullName !== 'string')) {
      return res.status(400).json({ error: true, message: 'Valid email, password, and profile values are required' });
    }
    if (!registrationAllowed(String(email))) {
      return res.status(403).json({
        error: true,
        message: 'Registration is restricted. Set ALLOW_REGISTRATION=true during initial setup or configure ALLOWED_REGISTRATION_EMAILS.',
      });
    }

    const db = getSupabaseClient();
    const adminDb = supabaseAdmin || db;

    // ---- Strategy 1: Use admin API if service role key is available ----
    if (hasSupabaseServiceRole() && supabaseAdmin) {
      try {
        const { data: adminUser, error: adminError } = await supabaseAdmin.auth.admin.createUser({
          email,
          password,
          email_confirm: true,  // Auto-confirm email
          user_metadata: { full_name: fullName || '' },
        });

        if (!adminError && adminUser?.user) {
          // Create profile
          await adminDb.from('profiles').upsert({
            id: adminUser.user.id, email: adminUser.user.email || email,
            full_name: fullName || null,
            created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          }, { onConflict: 'id' });

          // Auto-login
          const { data: loginData, error: loginError } = await db.auth.signInWithPassword({ email, password });
          if (!loginError && loginData?.session) {
            return res.status(201).json({
              success: true,
              user: { id: adminUser.user.id, email: adminUser.user.email, fullName: fullName || null },
              session: {
                accessToken: loginData.session.access_token,
                refreshToken: loginData.session.refresh_token,
                expiresAt: loginData.session.expires_at,
              },
            });
          }

          // Admin create worked but auto-login failed
          return res.status(201).json({
            success: true,
            user: { id: adminUser.user.id, email: adminUser.user.email, fullName: fullName || null },
            session: null,
            message: 'Account created. Please log in.',
          });
        }
        // If admin create failed, fall through to standard signup
        console.warn('Admin createUser failed, trying standard signup:', adminError?.message);
      } catch (e: any) {
        console.warn('Admin API not available:', e.message);
      }
    }

    // ---- Strategy 2: Standard signUp ----
    const { data: authData, error: authError } = await db.auth.signUp({
      email,
      password,
      options: { data: { full_name: fullName || '' } },
    });

    if (authError) {
      return res.status(400).json({ error: true, message: authError.message });
    }
    if (!authData.user) {
      return res.status(400).json({ error: true, message: 'User creation failed' });
    }

    // Create profile
    await adminDb.from('profiles').upsert({
      id: authData.user.id, email: authData.user.email || email,
      full_name: fullName || null,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }, { onConflict: 'id' });

    // If session already returned (email confirm disabled), use it
    if (authData.session) {
      return res.status(201).json({
        success: true,
        user: { id: authData.user.id, email: authData.user.email, fullName: fullName || null },
        session: {
          accessToken: authData.session.access_token,
          refreshToken: authData.session.refresh_token,
          expiresAt: authData.session.expires_at,
        },
      });
    }

    // Try auto-login (works if email confirmation is disabled or user was auto-confirmed)
    try {
      const { data: loginData, error: loginError } = await db.auth.signInWithPassword({ email, password });
      if (!loginError && loginData?.session) {
        return res.status(201).json({
          success: true,
          user: { id: authData.user.id, email: authData.user.email, fullName: fullName || null },
          session: {
            accessToken: loginData.session.access_token,
            refreshToken: loginData.session.refresh_token,
            expiresAt: loginData.session.expires_at,
          },
        });
      }
    } catch (e) {
      // Ignore auto-login failure
    }

    // No session available — tell frontend
    res.status(201).json({
      success: true,
      user: { id: authData.user.id, email: authData.user.email, fullName: fullName || null },
      session: null,
      message: 'Account created. Please check your email or log in.',
    });
  } catch (err: any) {
    console.error('Register error:', err.message);
    res.status(500).json({ error: true, message: 'Registration failed' });
  }
});

// POST /api/auth/login — Sign in and get tokens
router.post('/login', credentialLimiter, async (req: Request, res: Response) => {
  try {
    if (!hasSupabaseCredentials()) {
      return res.status(503).json({ error: true, message: 'Auth service not configured' });
    }

    const { email, password } = req.body;
    if (!isNonEmptyString(email, 254) || !isNonEmptyString(password, 500)) {
      return res.status(400).json({ error: true, message: 'Valid email and password values are required' });
    }

    const db = getSupabaseClient();
    const { data, error } = await db.auth.signInWithPassword({ email, password });

    if (error || !data.session) {
      return res.status(401).json({ error: true, message: error?.message || 'Login failed' });
    }

    res.json({
      success: true,
      user: {
        id: data.user.id,
        email: data.user.email,
        fullName: data.user.user_metadata?.full_name || '',
      },
      session: {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at,
      },
    });
  } catch (err: any) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: true, message: 'Login failed' });
  }
});

// POST /api/auth/verify-token — Verify a token and return user info
router.post('/verify-token', async (req: Request, res: Response) => {
  try {
    const token = req.headers.authorization?.replace('Bearer ', '') || req.body.token;
    if (!isNonEmptyString(token, 4096)) {
      return res.status(401).json({ error: true, message: 'Valid token required' });
    }

    const db = getSupabaseClient();
    const { data, error } = await db.auth.getUser(token);

    if (error || !data?.user) {
      return res.status(401).json({ error: true, message: 'Invalid token' });
    }

    // Sync profile
    const adminDb = supabaseAdmin || db;
    await adminDb.from('profiles').upsert({
      id: data.user.id,
      email: data.user.email,
      full_name: data.user.user_metadata?.full_name || null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'id' });

    res.json({
      success: true,
      user: {
        id: data.user.id,
        email: data.user.email,
        fullName: data.user.user_metadata?.full_name || '',
        avatarUrl: data.user.user_metadata?.avatar_url || null,
      },
    });
  } catch (err: any) {
    console.error('Verify token error:', err.message);
    res.status(500).json({ error: true, message: 'Token verification failed' });
  }
});

// GET /api/auth/user — Get current user profile (requires auth)
router.get('/user', requireAuth, async (req: Request, res: Response) => {
  try {
    const db = supabaseAdmin || getSupabaseClient();
    const { data } = await db
      .from('profiles')
      .select('*')
      .eq('id', req.userId!)
      .single();

    res.json({
      success: true,
      user: data ? {
        id: data.id,
        email: data.email,
        fullName: data.full_name,
        avatarUrl: data.avatar_url,
        phone: data.phone,
        createdAt: data.created_at,
      } : {
        id: req.userId,
        email: req.user?.email,
        fullName: req.user?.fullName,
      },
    });
  } catch (err: any) {
    console.error('auth-supabase.ts request failed:', err);
    res.status(500).json({ error: true, message: 'Failed to get user' });
  }
});

// POST /api/auth/logout — revoke the caller's Supabase session when possible.
// Frontend clients also sign out locally, but a stateless acknowledgement alone
// would leave access/refresh tokens usable after a user explicitly logged out.
router.post('/logout', requireAuth, async (req: Request, res: Response) => {
  if (!hasSupabaseServiceRole() || !supabaseAdmin) {
    return res.json({
      success: true,
      serverSideRevocation: false,
      message: 'Logged out locally. Configure SUPABASE_SERVICE_ROLE_KEY for server-side token revocation.',
    });
  }

  try {
    const { error } = await supabaseAdmin.auth.admin.signOut(req.supabaseToken!, 'local');
    if (error) {
      return res.status(500).json({ error: true, message: 'Token revocation failed' });
    }
    return res.json({ success: true, serverSideRevocation: true, message: 'Logged out' });
  } catch (err: any) {
    console.error('Logout revocation error:', err.message);
    return res.status(500).json({ error: true, message: 'Token revocation failed' });
  }
});

// PUT /api/auth/profile — Update profile (requires auth)
router.put('/profile', requireAuth, async (req: Request, res: Response) => {
  try {
    const { fullName, avatarUrl, phone } = req.body;
    if ((fullName !== undefined && fullName !== null && (typeof fullName !== 'string' || fullName.length > 200)) ||
        (avatarUrl !== undefined && avatarUrl !== null && (typeof avatarUrl !== 'string' || avatarUrl.length > 2048)) ||
        (phone !== undefined && phone !== null && (typeof phone !== 'string' || phone.length > 50))) {
      return res.status(400).json({ error: true, message: 'Valid profile values are required' });
    }
    const db = supabaseAdmin || getSupabaseClient();

    const { data, error } = await db
      .from('profiles')
      .update({
        full_name: fullName,
        avatar_url: avatarUrl,
        phone,
        updated_at: new Date().toISOString(),
      })
      .eq('id', req.userId!)
      .select()
      .single();

    if (error) {
      console.error('Profile update failed:', error.message);
      return res.status(400).json({ error: true, message: 'Profile update failed' });
    }

    res.json({
      success: true,
      user: {
        id: data.id,
        email: data.email,
        fullName: data.full_name,
        avatarUrl: data.avatar_url,
        phone: data.phone,
      },
    });
  } catch (err: any) {
    console.error('auth-supabase.ts request failed:', err);
    res.status(500).json({ error: true, message: 'Profile update failed' });
  }
});

// DELETE /api/auth/account — Delete account (requires auth)
router.delete('/account', requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const db = (hasSupabaseServiceRole() && supabaseAdmin) || (req.supabaseToken ? createAuthenticatedClient(req.supabaseToken) : getSupabaseClient());
    const deletionFailures: string[] = [];

    // If this account owns the live WhatsApp automation session, log it out
    // before deleting data. Otherwise messages could continue arriving and be
    // re-persisted after the account was supposedly erased.
    if (getSessionOwner() === userId) {
      try {
        await logoutWhatsApp();
        clearLocalWhatsAppArtifacts();
      } catch (err: any) {
        console.error('WhatsApp local cleanup during account deletion failed:', err?.message || err);
        deletionFailures.push(`local whatsapp artifacts: ${err?.message || 'cleanup failed'}`);
      }
    }

    // Wipe every user-owned table, including chat history, inferred memory,
    // media references, privacy settings, sync state, and activity logs.
    deletionFailures.push(...await deleteUserOwnedData(db, userId));

    // Delete the auth identity and inspect the result. Most schemas cascade this
    // too, but the explicit sweep above protects deployments missing cascades.
    // Invocation alone is not proof: missing service-role configuration or an
    // admin API error means deletion is incomplete and must fail closed.
    const authUserDeletion = await deleteAuthUserAccount(userId);
    if (!authUserDeletion.ok) {
      deletionFailures.push(authUserDeletion.message);
    }

    if (deletionFailures.length) {
      const status = !authUserDeletion.ok && authUserDeletion.status === 503 && deletionFailures.length === 1 ? 503 : 500;
      return res.status(status).json({
        error: true,
        message: 'Account deletion incomplete: ' + deletionFailures.join('; '),
      });
    }

    res.json({ success: true, message: 'Account deleted' });
  } catch (err: any) {
    console.error('Account deletion failed:', err.message);
    res.status(500).json({ error: true, message: 'Account deletion failed' });
  }
});

// POST /api/auth/refresh — Refresh an expired token
router.post('/refresh', async (req: Request, res: Response) => {
  try {
    const { refreshToken } = req.body;
    if (!isNonEmptyString(refreshToken, 4096)) {
      return res.status(400).json({ error: true, message: 'Valid refresh token required' });
    }

    const db = getSupabaseClient();
    const { data, error } = await db.auth.refreshSession({ refresh_token: refreshToken });

    if (error || !data.session) {
      return res.status(401).json({ error: true, message: error?.message || 'Refresh failed' });
    }

    res.json({
      success: true,
      session: {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
        expiresAt: data.session.expires_at,
      },
    });
  } catch (err: any) {
    console.error('auth-supabase.ts request failed:', err);
    res.status(500).json({ error: true, message: 'Token refresh failed' });
  }
});

export default router;
