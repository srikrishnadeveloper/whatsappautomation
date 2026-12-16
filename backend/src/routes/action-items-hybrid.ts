/**
 * Action Items API Routes - Hybrid Version
 * Uses Supabase when available, falls back to in-memory storage
 * All routes require auth (applied in index.ts). Uses req.userId for data isolation.
 */

import { Router, Request, Response } from 'express';
import { hybridActionItems } from '../services/hybrid-action-items';

import { csvCell } from '../utils/csv';
import { nextRecurrenceDueDate } from '../services/recurrence';
const router = Router();

function isNonEmptyString(value: unknown, maxLength = 1000): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

function optionalString(value: unknown, maxLength = 1000): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.length <= maxLength);
}

function validTags(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.length <= 25 && value.every(tag => typeof tag === 'string' && tag.length <= 100));
}

function validEnum(value: unknown, allowed: string[]): boolean {
  return value === undefined || (typeof value === 'string' && allowed.includes(value));
}

// SSE clients for real-time updates, isolated by authenticated user.
const sseClients = new Map<string, Set<Response>>();

function addSseClient(userId: string, client: Response) {
  const clients = sseClients.get(userId) || new Set<Response>();
  clients.add(client);
  sseClients.set(userId, clients);
}

function removeSseClient(userId: string, client: Response) {
  const clients = sseClients.get(userId);
  if (!clients) return;
  clients.delete(client);
  if (!clients.size) sseClients.delete(userId);
}

function broadcast(userId: string | undefined, event: string, data: any) {
  if (!userId) return;
  const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const clients = sseClients.get(userId);
  if (!clients) return;
  clients.forEach(client => {
    try { client.write(message); } catch { removeSseClient(userId, client); }
  });
}

// SSE endpoint for real-time updates (auth via ?token= query param)
router.get('/stream', async (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  res.write(`event: connected\ndata: ${JSON.stringify({ timestamp: new Date().toISOString() })}\n\n`);

  try {
    const stats = await hybridActionItems.getStats(req.userId, req.supabaseToken);
    res.write(`event: stats\ndata: ${JSON.stringify(stats)}\n\n`);
  } catch (error) {
    console.error('Error getting stats for SSE:', error);
  }

  addSseClient(req.userId!, res);

  const heartbeat = setInterval(() => {
    try { res.write(`event: ping\ndata: ${JSON.stringify({ time: Date.now() })}\n\n`); }
    catch { clearInterval(heartbeat); removeSseClient(req.userId!, res); }
  }, 30000);

  req.on('close', () => {
    clearInterval(heartbeat);
    removeSseClient(req.userId!, res);
  });
});

// Get all action items
router.get('/', async (req: Request, res: Response) => {
  try {
    const { status, priority, category, search, tag, dueBefore, dueAfter, limit, offset } = req.query;
    const result = await hybridActionItems.getAll({
      status: status as string,
      priority: priority as string,
      category: category as string,
      search: search as string,
      tag: tag as string,
      dueBefore: dueBefore as string,
      dueAfter: dueAfter as string,
      limit: limit ? parseInt(limit as string) : undefined,
      offset: offset ? parseInt(offset as string) : undefined,
      userId: req.userId,
      jwt: req.supabaseToken
    });

    res.json({ success: true, data: result.data, total: result.total, filters: { status, priority, category, search }, storage: hybridActionItems.getStorageType() });
  } catch (error: any) {
    console.error('Error fetching action items:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// GET /api/action-items/export - Download the user's action items as CSV or JSON
router.get('/export', async (req: Request, res: Response) => {
  try {
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const result = await hybridActionItems.getAll({
      limit: 10000,
      userId: req.userId,
      jwt: req.supabaseToken
    });

    const rows = result.data || [];
    const stamp = new Date().toISOString().slice(0, 10);

    if (format === 'csv') {
      const header = ['id', 'title', 'description', 'status', 'priority', 'category', 'due_date', 'due_time', 'tags', 'created_at', 'completed_at'];
      const lines = [header.join(',')];
      for (const item of rows as any[]) {
        lines.push([
          item.id, item.title, item.description, item.status, item.priority, item.category,
          item.due_date || item.dueDate || '', item.due_time || item.dueTime || '',
          Array.isArray(item.tags) ? item.tags.join(';') : '',
          item.created_at || '', item.completed_at || '',
        ].map(csvCell).join(','));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="action-items-${stamp}.csv"`);
      return res.send(lines.join('\n'));
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="action-items-${stamp}.json"`);
    res.json({ exportedAt: new Date().toISOString(), count: rows.length, truncated: result.total > rows.length, actionItems: rows });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get stats
router.get('/stats', async (req: Request, res: Response) => {
  try {
    const stats = await hybridActionItems.getStats(req.userId, req.supabaseToken);
    res.json({ success: true, data: stats, storage: hybridActionItems.getStorageType() });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get single action item
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const item = await hybridActionItems.get(req.params.id, req.userId, req.supabaseToken);
    if (!item) return res.status(404).json({ success: false, error: 'Action item not found' });
    res.json({ success: true, data: item, storage: hybridActionItems.getStorageType() });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Create action item manually
router.post('/', async (req: Request, res: Response) => {
  try {
    const { title, description, priority, category, dueDate, dueTime, tags, recurrence } = req.body;
    if (!isNonEmptyString(title, 500)) return res.status(400).json({ success: false, error: 'Title must be a non-empty string' });
    if (!optionalString(description, 5000) || !validEnum(priority, ['urgent', 'high', 'medium', 'low']) ||
        !validEnum(category, ['work', 'study', 'personal', 'urgent', 'other']) ||
        !optionalString(dueDate, 50) || !optionalString(dueTime, 50) || !validTags(tags) ||
        (recurrence !== undefined && recurrence !== null && recurrence !== 'daily' && recurrence !== 'weekly')) {
      return res.status(400).json({ success: false, error: 'Invalid action item field types' });
    }

    const item = await hybridActionItems.add({
      messageId: null, title,
      description: description || null,
      priority: priority || 'medium',
      category: category || 'other',
      dueDate: dueDate || null,
      dueTime: dueTime || null,
      recurrence: recurrence || null,
      tags: tags || [],
      sender: 'Manual', chatName: null,
      originalMessage: description || title,
      aiConfidence: null, status: 'pending', completedAt: null
    }, req.userId, req.supabaseToken);

    broadcast(req.userId, 'created', item);
    res.status(201).json({ success: true, data: item, storage: hybridActionItems.getStorageType() });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});


// Completing a recurring item spawns its next instance, due one interval after
// the original schedule (rolled forward past today). Shared by both completion
// paths — the /complete endpoint and PATCH status transitions, which is what
// the UI actually uses. Spawning must never fail the completion itself.
async function spawnNextRecurrence(item: any, userId?: string, jwt?: string) {
  if (!item?.recurrence) return null;
  try {
    // Uncompleting and re-completing must not duplicate the series: if a
    // pending instance with the same title and recurrence already exists,
    // the next occurrence is already on the list.
    const existing = await hybridActionItems.getAll({ status: 'pending', userId, jwt });
    const dupe = existing?.data?.find((candidate: any) =>
      candidate.id !== item.id && candidate.title === item.title && candidate.recurrence === item.recurrence);
    if (dupe) return null;
    const spawned = await hybridActionItems.add({
      messageId: item.messageId,
      title: item.title,
      description: item.description,
      priority: item.priority,
      category: item.category,
      dueDate: nextRecurrenceDueDate(item.dueDate, item.recurrence),
      dueTime: item.dueTime,
      recurrence: item.recurrence,
      tags: item.tags || [],
      sender: item.sender || 'Manual',
      chatName: item.chatName || null,
      originalMessage: item.originalMessage || item.title,
      aiConfidence: item.aiConfidence ?? null,
      status: 'pending',
      completedAt: null,
    } as any, userId, jwt);
    if (spawned) broadcast(userId, 'created', spawned);
    return spawned;
  } catch (spawnError: any) {
    console.error('Recurrence spawn failed:', spawnError.message);
    return null;
  }
}

// Update action item
router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const updates = req.body;
    const filteredUpdates: any = {};
    for (const field of ['title', 'description', 'priority', 'category', 'dueDate', 'dueTime', 'tags', 'status', 'recurrence']) {
      if (updates[field] !== undefined) filteredUpdates[field] = updates[field];
    }
    if (Object.keys(filteredUpdates).length === 0) {
      return res.status(400).json({ success: false, error: 'No valid fields to update' });
    }
    if ((filteredUpdates.title !== undefined && !isNonEmptyString(filteredUpdates.title, 500)) ||
        !optionalString(filteredUpdates.description, 5000) ||
        !validEnum(filteredUpdates.priority, ['urgent', 'high', 'medium', 'low']) ||
        !validEnum(filteredUpdates.category, ['work', 'study', 'personal', 'urgent', 'other']) ||
        !validEnum(filteredUpdates.status, ['pending', 'in_progress', 'completed', 'cancelled']) ||
        !optionalString(filteredUpdates.dueDate, 50) || !optionalString(filteredUpdates.dueTime, 50) ||
        !validTags(filteredUpdates.tags) ||
        (filteredUpdates.recurrence !== undefined && filteredUpdates.recurrence !== null && filteredUpdates.recurrence !== 'daily' && filteredUpdates.recurrence !== 'weekly')) {
      return res.status(400).json({ success: false, error: 'Invalid action item update types' });
    }
    const item = await hybridActionItems.update(req.params.id, filteredUpdates, req.userId, req.supabaseToken);
    if (!item) return res.status(404).json({ success: false, error: 'Action item not found' });
    broadcast(req.userId, 'updated', item);
    let spawned: any = null;
    if (filteredUpdates.status === 'completed') {
      spawned = await spawnNextRecurrence(item, req.userId, req.supabaseToken);
    }
    res.json({ success: true, data: item, spawned, storage: hybridActionItems.getStorageType() });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Complete action item
router.post('/:id/complete', async (req: Request, res: Response) => {
  try {
    const item = await hybridActionItems.complete(req.params.id, req.userId, req.supabaseToken);
    if (!item) return res.status(404).json({ success: false, error: 'Action item not found' });
    broadcast(req.userId, 'updated', item);

    const spawned = await spawnNextRecurrence(item, req.userId, req.supabaseToken);

    res.json({ success: true, data: item, spawned, storage: hybridActionItems.getStorageType() });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Clear all action items
router.delete('/clear', async (req: Request, res: Response) => {
  try {
    const count = await hybridActionItems.clearAll(req.userId, req.supabaseToken);
    broadcast(req.userId, 'cleared', { count });
    res.json({ success: true, message: `Cleared ${count} action items`, count, storage: hybridActionItems.getStorageType() });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Delete action item
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const success = await hybridActionItems.delete(req.params.id, req.userId, req.supabaseToken);
    if (!success) return res.status(404).json({ success: false, error: 'Action item not found' });
    broadcast(req.userId, 'deleted', { id: req.params.id });
    res.json({ success: true, message: 'Action item deleted' });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Bulk complete
router.post('/bulk/complete', async (req: Request, res: Response) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length > 200 || !ids.every(id => typeof id === 'string' && id.length <= 200)) {
      return res.status(400).json({ success: false, error: 'ids must be an array of up to 200 string IDs' });
    }

    const completed: string[] = [];
    const failed: string[] = [];
    for (const id of ids) {
      const result = await hybridActionItems.complete(id, req.userId, req.supabaseToken);
      if (result) { completed.push(id); broadcast(req.userId, 'updated', result); }
      else { failed.push(id); }
    }
    res.json({ success: true, completed, failed });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Bulk delete
router.post('/bulk/delete', async (req: Request, res: Response) => {
  try {
    const { ids } = req.body;
    if (!Array.isArray(ids) || ids.length > 200 || !ids.every(id => typeof id === 'string' && id.length <= 200)) {
      return res.status(400).json({ success: false, error: 'ids must be an array of up to 200 string IDs' });
    }

    const deleted: string[] = [];
    const failed: string[] = [];
    for (const id of ids) {
      const result = await hybridActionItems.delete(id, req.userId, req.supabaseToken);
      if (result) { deleted.push(id); broadcast(req.userId, 'deleted', { id }); }
      else { failed.push(id); }
    }
    res.json({ success: true, deleted, failed });
  } catch (error: any) {
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;