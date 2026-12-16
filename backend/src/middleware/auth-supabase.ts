/**
 * Supabase Auth Middleware
 * Verifies Supabase JWT tokens and sets req.userId / req.user
 */

import { Request, Response, NextFunction } from 'express';
import { getSupabaseClient, hasSupabaseCredentials } from '../config/supabase';

// Extend Express Request type
declare global {
  namespace Express {
    interface Request {
      userId?: string;
      supabaseToken?: string;
      user?: {
        id: string;
        email: string;
        fullName?: string;
      };
    }
  }
}

/**
 * Extract token from Authorization header or query param (for SSE)
 */
export function extractToken(req: Request): string | null {
  // Check Authorization header first
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.substring(7);
  }

  // Query-string bearer tokens are intentionally unsupported. They leak through
  // browser history, analytics, and infrastructure logs; SSE clients must use
  // fetch streaming with an Authorization header instead of EventSource.
  return null;
}

/**
 * requireAuth - Blocks request if not authenticated
 * Sets req.userId and req.user on success
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  // Demo bypass is for local UI review only. Refuse to honor it in production
  // so a misconfigured deployment can never expose the API unauthenticated.
  if (process.env.DEMO_BYPASS === '1' && process.env.NODE_ENV !== 'production') {
    req.userId = 'demo-user';
    req.user = { id: 'demo-user', email: 'demo@mindline.local', fullName: 'Demo User' };
    next();
    return;
  }
  if (!hasSupabaseCredentials()) {
    res.status(503).json({ error: true, message: 'Auth service not configured' });
    return;
  }

  const token = extractToken(req);
  if (!token) {
    res.status(401).json({ error: true, message: 'Authentication required. Provide a Bearer token.' });
    return;
  }

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data?.user) {
      res.status(401).json({ error: true, message: 'Invalid or expired token' });
      return;
    }

    req.userId = data.user.id;
    req.supabaseToken = token; // Store JWT for per-user DB access
    req.user = {
      id: data.user.id,
      email: data.user.email || '',
      fullName: data.user.user_metadata?.full_name || data.user.user_metadata?.name || '',
    };

    next();
  } catch (err: any) {
    console.error('Auth middleware error:', err.message);
    res.status(401).json({ error: true, message: 'Authentication failed' });
  }
}

/**
 * optionalAuth - Continues even without auth, but sets req.userId if token is valid
 */
export async function optionalAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = extractToken(req);
  if (!token || !hasSupabaseCredentials()) {
    next();
    return;
  }

  try {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase.auth.getUser(token);

    if (!error && data?.user) {
      req.userId = data.user.id;
      req.supabaseToken = token; // Store JWT for per-user DB access
      req.user = {
        id: data.user.id,
        email: data.user.email || '',
        fullName: data.user.user_metadata?.full_name || data.user.user_metadata?.name || '',
      };
    }
  } catch {
    // Silently continue without auth
  }

  next();
}
