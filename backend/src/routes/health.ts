/**
 * Health Check Route
 */

import { Router } from 'express';
import { supabase, supabaseAdmin } from '../config/supabase';
import { systemState } from '../services/system-state';
import { isMLClassifierReady, getMLClassifierStatus } from '../classifier/ml';
import { isDemoMode } from '../utils/demo-mode';

const router = Router();

router.get('/', async (req, res) => {
  const mlStatus = getMLClassifierStatus();
  const health = {
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    // Render injects RENDER_GIT_COMMIT automatically; exposing it makes
    // deploy staleness debugging a single curl instead of guesswork.
    commit: process.env.RENDER_GIT_COMMIT || null,
    systemState: systemState.getState(),
    demoMode: isDemoMode(),
    services: {
      api: 'ok',
      supabase: 'not configured',
      // The service-role key silently falls back to the anon client when
      // missing (see config/supabase.ts) — every RLS-bypassing server operation
      // then fails in confusing ways. Surfacing it here is the difference
      // between a one-curl diagnosis and an hour of wondering why the
      // redeployed backend "connects" but nothing works.
      supabaseServiceRole: process.env.SUPABASE_SERVICE_ROLE_KEY ? 'configured' : 'MISSING — server operations degraded',
      gemini: process.env.GOOGLE_AI_API_KEY ? 'configured' : 'not configured',
      ml_classifier: isMLClassifierReady() ? 'ready' : (mlStatus.error || 'not loaded'),
    },
    ml: isMLClassifierReady() ? {
      accuracy: mlStatus.meta?.categoryAccuracy,
      method: mlStatus.meta?.method,
      categories: mlStatus.meta?.categories,
    } : null,
  };

  // Test Supabase connection if client exists
  if (supabase) {
    try {
      const { error } = await supabase.from('messages').select('id').limit(1);
      health.services.supabase = error ? 'error' : 'ok';
    } catch (err) {
      health.services.supabase = 'error';
    }
  }

  res.json(health);
});

export default router;
