/**
 * Activity Logs API Route
 * Provides real-time logs and activity feed
 */

import { Router, Request, Response } from 'express';
import { getRecentLogs, addLogClient, removeLogClient, clearLogs, addLog } from '../services/activity-log';
import { getSessionOwner } from '../services/whatsapp-integrated';

import { isDemoMode } from '../utils/demo-mode';
const router = Router();

// Activity logs include private message previews, AI queries, memory writes,
// media events, and operational details. They are diagnostics for the single
// WhatsApp session owner, not a per-user activity feed for every account.
router.use((req: Request, res: Response, next) => {
  if (isDemoMode()) return next();
  const owner = getSessionOwner();
  if (!owner || owner !== req.userId) {
    return res.status(403).json({
      success: false,
      error: 'Activity logs are available only to the WhatsApp session owner'
    });
  }
  next();
});

// GET /api/logs - Get recent logs
router.get('/', (req: Request, res: Response) => {
  const logs = getRecentLogs();
  res.json({
    success: true,
    data: logs,
    count: logs.length
  });
});

// GET /api/logs/stream - SSE stream for real-time logs
router.get('/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  // Send initial data
  res.write(`data: ${JSON.stringify({ type: 'connected', message: 'Log stream connected' })}\n\n`);

  // Add client
  addLogClient(res);

  // Heartbeat every 30 seconds
  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat\n\n`);
    } catch (e) {
      clearInterval(heartbeat);
      removeLogClient(res);
    }
  }, 30000);

  // Cleanup on close
  req.on('close', () => {
    clearInterval(heartbeat);
    removeLogClient(res);
  });
});

// DELETE /api/logs - Clear logs
router.delete('/', (req: Request, res: Response) => {
  clearLogs();
  res.json({
    success: true,
    message: 'Logs cleared'
  });
});

// POST /api/logs - Add a log (for testing)
router.post('/', (req: Request, res: Response) => {
  const { type = 'info', icon = 'ℹ️', title, details } = req.body;
  const validTypes = new Set(['error', 'message', 'info', 'success', 'warning']);
  
  if (typeof title !== 'string' || title.trim().length === 0 || title.length > 500 ||
      typeof type !== 'string' || type.length > 50 || !validTypes.has(type) || typeof icon !== 'string' || icon.length > 20 ||
      (details !== undefined && details !== null && typeof details !== 'string' && typeof details !== 'object')) {
    return res.status(400).json({
      success: false,
      error: 'Valid bounded log title/type values are required'
    });
  }

  const entry = addLog(type as any, icon, title, details);
  res.json({
    success: true,
    data: entry
  });
});

export default router;
