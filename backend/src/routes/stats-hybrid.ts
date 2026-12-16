/**
 * Statistics API Route - Hybrid Version
 * Get analytics and stats using hybrid message store (Supabase or in-memory)
 * All routes require auth (applied in index.ts). Uses req.userId for data isolation.
 */

import { Router } from 'express';
import { hybridMessageStore } from '../services/hybrid-message-store';
import { hybridActionItems } from '../services/hybrid-action-items';

const router = Router();

// GET /api/stats - Get overall statistics
router.get('/', async (req, res) => {
  try {
    const stats = await hybridMessageStore.getStats(req.userId, req.supabaseToken);
    
    // Get action items count
    const { data: actions, total: actionsTotal } = await hybridActionItems.getAll({ limit: 1000, userId: req.userId, jwt: req.supabaseToken });
    const pendingActions = actions.filter((a: any) => a.status === 'pending').length;
    
    // Get recent 24h count
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: allMessages } = await hybridMessageStore.getAll({ limit: 1000, userId: req.userId, jwt: req.supabaseToken });
    const recent24h = allMessages.filter((m: any) => {
      const timestamp = m.timestamp || m.created_at;
      return timestamp && timestamp >= yesterday;
    }).length;
    
    res.json({
      success: true,
      data: {
        overview: {
          total_messages: stats.total || 0,
          recent_24h: recent24h,
          tasks_created: actionsTotal || 0,
          pending_review: pendingActions || 0
        },
        by_classification: stats.byClassification || {},
        by_decision: stats.byDecision || {},
        by_priority: stats.byPriority || {},
        timestamp: new Date().toISOString()
      },
      storage: hybridMessageStore.getStorageType()
    });
  } catch (error: any) {
    console.error('Error fetching stats:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// GET /api/stats/timeline - Get message counts by date
router.get('/timeline', async (req, res) => {
  try {
    const { days = 7 } = req.query;
    const daysAgo = new Date(Date.now() - Number(days) * 24 * 60 * 60 * 1000).toISOString();
    
    const { data: messages } = await hybridMessageStore.getAll({ 
      limit: 1000, userId: req.userId, jwt: req.supabaseToken
    });
    
    // Filter for recent messages and build timeline
    const timeline: Record<string, { total: number; work: number; study: number; ignore: number }> = {};
    
    messages
      .filter((m: any) => m.created_at >= daysAgo || m.timestamp >= daysAgo)
      .forEach((m: any) => {
        const dateStr = m.timestamp || m.created_at;
        const date = dateStr.split('T')[0];
        if (!timeline[date]) {
          timeline[date] = { total: 0, work: 0, study: 0, ignore: 0 };
        }
        timeline[date].total++;
        if (m.classification === 'work') timeline[date].work++;
        if (m.classification === 'study') timeline[date].study++;
        if (m.classification === 'ignore') timeline[date].ignore++;
      });

    // Return a continuous day series across the whole requested range.
    // Days without messages must be present as zero bars: omitting them
    // visually compresses the axis and makes sparse activity look consecutive.
    // Keys use the same UTC-date derivation as the grouping above.
    const span = Math.max(1, Math.min(90, Number(days) || 7));
    const series: Array<{ date: string; total: number; work: number; study: number; ignore: number }> = [];
    const todayUtc = new Date().toISOString().split('T')[0];
    const end = new Date(`${todayUtc}T00:00:00.000Z`).getTime();
    for (let i = span - 1; i >= 0; i--) {
      const key = new Date(end - i * 86400000).toISOString().split('T')[0];
      series.push({ date: key, ...(timeline[key] || { total: 0, work: 0, study: 0, ignore: 0 }) });
    }

    res.json({
      success: true,
      data: series,
      storage: hybridMessageStore.getStorageType()
    });
  } catch (error: any) {
    console.error('Error fetching timeline:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// GET /api/stats/top-senders - Get top message senders
router.get('/top-senders', async (req, res) => {
  try {
    const { limit = 10 } = req.query;
    const { data: messages } = await hybridMessageStore.getAll({ limit: 1000, userId: req.userId, jwt: req.supabaseToken });
    
    // Count by sender
    const senderCounts: Record<string, number> = {};
    messages.forEach((m: any) => {
      const sender = m.sender || 'Unknown';
      senderCounts[sender] = (senderCounts[sender] || 0) + 1;
    });

    // Sort and limit
    const sorted = Object.entries(senderCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, Number(limit))
      .map(([sender, count]) => ({ sender, count }));

    res.json({
      success: true,
      data: sorted,
      storage: hybridMessageStore.getStorageType()
    });
  } catch (error: any) {
    console.error('Error fetching top senders:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// GET /api/stats/summary - Quick summary for dashboard
router.get('/summary', async (req, res) => {
  try {
    const stats = await hybridMessageStore.getStats(req.userId, req.supabaseToken);
    
    res.json({
      success: true,
      data: {
        messages: {
          total: stats.total || 0,
          today: 0
        },
        classifications: stats.byClassification || {},
        priorities: stats.byPriority || {},
        decisions: stats.byDecision || {},
        timestamp: new Date().toISOString()
      },
      storage: hybridMessageStore.getStorageType()
    });
  } catch (error: any) {
    console.error('Error fetching summary:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

export default router;
