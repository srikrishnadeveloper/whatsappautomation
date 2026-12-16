/**
 * Gmail Routes
 * API endpoints for Gmail integration: sync, list, stats, tokens
 */

import { Router, Request, Response } from 'express';
import {
  saveGmailTokens,
  syncGmailMessages,
  getGmailMessages,
  getGmailStats,
  getGmailSyncStatus,
  hasGmailConnected,
  disconnectGmail,
  getGmailProfile,
} from '../services/gmail-service';
import { triggerUserSync } from '../services/gmail-auto-sync';
import { getDemoGmailMessages } from '../services/demo-data';

const router = Router();

const isNonEmptyString = (value: unknown, maxLength = 1000): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;

const optionalBoundedString = (value: unknown, maxLength = 1000): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.length <= maxLength);

const boundedInt = (value: unknown, fallback: number, min: number, max: number): number => {
  const parsed = typeof value === 'number' ? value : parseInt(String(value ?? ''), 10);
  return Number.isInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};

function demoGmailStats() {
  const messages = getDemoGmailMessages();
  const count = (field: 'classification' | 'decision' | 'priority') => messages.reduce<Record<string, number>>((acc, message) => {
    const key = message[field] || 'unknown';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  return {
    total: messages.length,
    by_classification: count('classification'),
    by_decision: count('decision'),
    by_priority: count('priority'),
  };
}


// POST /api/gmail/save-tokens
// Frontend sends Google OAuth tokens after sign-in
router.post('/save-tokens', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const { accessToken, refreshToken, expiresIn, googleEmail } = req.body;

    if (!isNonEmptyString(accessToken, 8192) || !optionalBoundedString(refreshToken, 8192) || !optionalBoundedString(googleEmail, 254)) {
      return res.status(400).json({ error: true, message: 'Valid bounded Gmail token values are required' });
    }
    if (expiresIn !== undefined && expiresIn !== null && (!Number.isInteger(Number(expiresIn)) || Number(expiresIn) < 1 || Number(expiresIn) > 315360000)) {
      return res.status(400).json({ error: true, message: 'expiresIn must be a valid positive integer' });
    }

    // If no email provided, try to get it from Gmail profile
    let email = googleEmail;
    if (!email) {
      try {
        const profile = await getGmailProfile(accessToken);
        email = profile.emailAddress;
      } catch (e) {
        email = null;
      }
    }

    await saveGmailTokens(userId, accessToken, refreshToken || null, expiresIn || null, email, req.supabaseToken);

    // Trigger an immediate background sync so emails appear right away
    triggerUserSync(userId, req.supabaseToken).catch(err => {
      console.log('📧 Background sync after token save failed (non-critical):', err.message);
    });

    res.json({
      success: true,
      message: 'Gmail tokens saved',
      email,
    });
  } catch (err: any) {
    console.error('Save Gmail tokens error:', err.message);
    res.status(500).json({
      error: true,
      message: err.message?.includes('ENCRYPTION_SECRET') ? err.message : 'Failed to save Gmail tokens'
    });
  }
});

// POST /api/gmail/sync
// Trigger a Gmail sync for the authenticated user
router.post('/sync', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const maxMessages = boundedInt(req.body.maxMessages, 25, 1, 100);

    if (process.env.DEMO_BYPASS === '1') {
      return res.json({
        success: true,
        data: { synced: 0, total: getDemoGmailMessages().length, demo: true, message: 'Demo Gmail dataset is already current' },
      });
    }

    const result = await syncGmailMessages(userId, maxMessages, req.supabaseToken);

    res.json({
      success: true,
      data: result,
    });
  } catch (err: any) {
    console.error('Gmail sync error:', err.message);
    // Detect expired / invalid Google token → send 401 so the client can prompt reconnect
    const isTokenErr =
      err.message?.includes('(401)') ||
      err.message?.includes('(403)') ||
      err.message?.includes('No Gmail access token') ||
      err.message?.includes('token');
    if (isTokenErr) {
      return res.status(401).json({
        error: true,
        reconnect: true,
        message: 'Gmail token expired or missing. Please sign out and sign in again with Google to reconnect.',
      });
    }
    res.status(500).json({ error: true, message: err.message || 'Gmail sync failed' });
  }
});

// GET /api/gmail/messages
// List Gmail messages from DB
router.get('/messages', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const { classification, decision, priority, search, limit, offset } = req.query;
    if (![classification, decision, priority, search, limit, offset].every(value => value === undefined || typeof value === 'string')) {
      return res.status(400).json({ error: true, message: 'Query filters must be scalar strings' });
    }

    if (process.env.DEMO_BYPASS === '1') {
      let rows = getDemoGmailMessages();
      if (classification) rows = rows.filter(message => message.classification === classification);
      if (decision) rows = rows.filter(message => message.decision === decision);
      if (priority) rows = rows.filter(message => message.priority === priority);
      if (search) {
        const needle = String(search).toLowerCase();
        rows = rows.filter(message => [message.subject, message.snippet, message.body_text, message.from_name, message.from_email].join(' ').toLowerCase().includes(needle));
      }
      const safeOffset = boundedInt(offset, 0, 0, 100000);
      const safeLimit = boundedInt(limit, 50, 1, 100);
      return res.json({
        success: true,
        data: rows.slice(safeOffset, safeOffset + safeLimit),
        pagination: { total: rows.length, hasMore: safeOffset + safeLimit < rows.length },
      });
    }

    const result = await getGmailMessages(userId, {
      classification: classification as string,
      decision: decision as string,
      priority: priority as string,
      search: search as string,
      limit: limit ? boundedInt(limit, 50, 1, 100) : undefined,
      offset: offset ? boundedInt(offset, 0, 0, 100000) : undefined,
    }, req.supabaseToken);

    res.json({
      success: true,
      data: result.data,
      pagination: {
        total: result.total,
        hasMore: (result.data.length + boundedInt(offset, 0, 0, 100000)) < result.total,
      },
    });
  } catch (err: any) {
    console.error('Gmail messages error:', err.message);
    res.status(500).json({ error: true, message: 'Failed to fetch Gmail messages' });
  }
});

// GET /api/gmail/stats
// Get Gmail classification stats
router.get('/stats', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const stats = process.env.DEMO_BYPASS === '1'
      ? demoGmailStats()
      : await getGmailStats(userId, req.supabaseToken);

    res.json({ success: true, data: stats });
  } catch (err: any) {
    console.error('Gmail stats error:', err.message);
    res.status(500).json({ error: true, message: 'Failed to get Gmail stats' });
  }
});

// GET /api/gmail/status
// Get Gmail connection & sync status
router.get('/status', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const status = process.env.DEMO_BYPASS === '1'
      ? {
          connected: true,
          email: 'demo@mindline.local',
          lastSyncAt: new Date().toISOString(),
          totalSynced: getDemoGmailMessages().length,
          syncEnabled: true,
        }
      : await getGmailSyncStatus(userId, req.supabaseToken);

    res.json({ success: true, data: status });
  } catch (err: any) {
    console.error('Gmail status error:', err.message);
    res.status(500).json({ error: true, message: 'Failed to get Gmail status' });
  }
});

// POST /api/gmail/disconnect
// Remove Gmail connection
router.post('/disconnect', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    await disconnectGmail(userId, req.supabaseToken);

    res.json({ success: true, message: 'Gmail disconnected' });
  } catch (err: any) {
    console.error('Gmail disconnect error:', err.message);
    res.status(500).json({ error: true, message: 'Failed to disconnect Gmail' });
  }
});

// POST /api/gmail/check-new
// Quick sync + return latest messages count (used by frontend polling)
router.post('/check-new', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    // Light sync — only 10 messages
    if (process.env.DEMO_BYPASS === '1') {
      return res.json({ success: true, data: { newMessages: 0, total: getDemoGmailMessages().length, demo: true } });
    }
    const result = await triggerUserSync(userId, req.supabaseToken);
    res.json({ success: true, data: result });
  } catch (err: any) {
    // Token expired → nudge frontend to reconnect
    if (err.message?.includes('401') || err.message?.includes('403') || err.message?.includes('No Gmail access token')) {
      return res.status(401).json({ error: true, reconnect: true, message: 'Token expired' });
    }
    res.status(500).json({ error: true, message: err.message || 'Check failed' });
  }
});

// DELETE /api/gmail/messages
// Clear all synced Gmail messages for user
router.delete('/messages', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const { getSupabaseClient, createAuthenticatedClient } = await import('../config/supabase');
    const db = req.supabaseToken ? createAuthenticatedClient(req.supabaseToken) : getSupabaseClient();

    await db.from('gmail_messages').delete().eq('user_id', userId);
    await db.from('gmail_sync_state').update({
      total_synced: 0,
      last_sync_at: null,
      updated_at: new Date().toISOString(),
    }).eq('user_id', userId);

    res.json({ success: true, message: 'Gmail messages cleared' });
  } catch (err: any) {
    console.error('Clear Gmail messages error:', err.message);
    res.status(500).json({ error: true, message: 'Failed to clear Gmail messages' });
  }
});

export default router;
