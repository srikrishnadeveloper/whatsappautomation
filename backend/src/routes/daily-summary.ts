/**
 * Daily Summary API Route
 * Generates comprehensive daily summaries with narrative text.
 * All routes require auth (applied in index.ts). Uses req.userId for data isolation.
 */

import { Router } from 'express';
import { hybridMessageStore } from '../services/hybrid-message-store';
import { hybridActionItems } from '../services/hybrid-action-items';
import { buildDailySummary } from '../services/daily-summary';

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
      error: error.message
    });
  }
});

// GET /api/daily-summary/week - Get summaries for the past week
router.get('/week', async (req, res) => {
  try {
    const summaries = [];

    for (let i = 0; i < 7; i++) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      date.setHours(0, 0, 0, 0);

      const nextDay = new Date(date);
      nextDay.setDate(nextDay.getDate() + 1);

      const startISO = date.toISOString();
      const endISO = nextDay.toISOString();

      const { data: allMessages } = await hybridMessageStore.getAll({ limit: 1000, userId: req.userId, jwt: req.supabaseToken });
      const messages = allMessages.filter((m: any) => {
        const timestamp = m.created_at || m.timestamp;
        return timestamp >= startISO && timestamp < endISO;
      });

      const { data: allActions } = await hybridActionItems.getAll({ limit: 1000, userId: req.userId, jwt: req.supabaseToken });
      const completedTasks = allActions.filter((a: any) => {
        const completed = a.completed_at || a.completedAt;
        return completed && completed >= startISO && completed < endISO;
      });

      summaries.push({
        date: date.toISOString(),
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
      error: error.message
    });
  }
});

export default router;
