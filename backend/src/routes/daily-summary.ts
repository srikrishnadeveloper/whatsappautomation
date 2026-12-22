/**
 * Daily Summary API Route
 * Generates comprehensive daily summaries with narrative text.
 * All routes require auth (applied in index.ts). Uses req.userId for data isolation.
 */

import { Router } from 'express';
import { hybridMessageStore } from '../services/hybrid-message-store';
import { hybridActionItems } from '../services/hybrid-action-items';
import { buildDailySummary } from '../services/daily-summary';
import { localDateString, localDayRangeUtc } from '../services/local-date';

const router = Router();

// GET /api/daily-summary?date=YYYY-MM-DD (optional, defaults to today)
router.get('/', async (req, res) => {
  try {
    const data = await buildDailySummary(req.userId, req.supabaseToken, req.query.date as string | undefined);
    res.json({
      success: true,
      data,
      storage: hybridMessageStore.getStorageType()
    });
  } catch (error: any) {
    console.error('Error generating daily summary:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to load daily summary' });
  }
});

// GET /api/daily-summary/week - Get summaries for the past week
router.get('/week', async (req, res) => {
  try {
    const summaries = [];

    const { data: allMessages } = await hybridMessageStore.getAll({ limit: 1000, userId: req.userId, jwt: req.supabaseToken });
    const { data: allActions } = await hybridActionItems.getAll({ limit: 1000, userId: req.userId, jwt: req.supabaseToken });

    // Owner-local day buckets — server-local midnights bucket the wrong
    // calendar day for the owner (before 05:30 IST the UTC date lags a day).
    const [ty, tm, td] = localDateString(new Date()).split('-').map(Number);
    for (let i = 0; i < 7; i++) {
      // Date.UTC overflow arithmetic handles month/year rollover exactly.
      // Emit the owner-local calendar date itself, not the UTC instant of the
      // local midnight: 18:30Z serializes with the *previous* day's date part,
      // so the digest chart mislabeled today's bar as yesterday and the current
      // day never appeared (surfaced by the browser verification lane).
      const localDate = new Date(Date.UTC(ty, tm - 1, td - i)).toISOString().slice(0, 10);
      const { startMs, endMs } = localDayRangeUtc(localDate);

      const startISO = new Date(startMs).toISOString();
      const endISO = new Date(endMs).toISOString();
      const date = localDate;

      const messages = allMessages.filter((m: any) => {
        const timestamp = m.timestamp || m.created_at;
        return timestamp >= startISO && timestamp < endISO;
      });

      const completedTasks = allActions.filter((a: any) => {
        const completed = a.completed_at || a.completedAt;
        return completed && completed >= startISO && completed < endISO;
      });

      summaries.push({
        date,
        messageCount: messages.length,
        tasksCompleted: completedTasks.length
      });
    }

    res.json({
      success: true,
      data: summaries,
      storage: hybridMessageStore.getStorageType()
    });
  } catch (error: any) {
    console.error('Error generating week summary:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to load daily summary' });
  }
});

export default router;
