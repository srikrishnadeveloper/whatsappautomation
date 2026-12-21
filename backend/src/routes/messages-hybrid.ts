/**
 * Messages API Routes - Hybrid Version
 * Uses Supabase when available, falls back to in-memory storage
 * All routes require auth (applied in index.ts). Uses req.userId for data isolation.
 */

import { Router } from 'express';
import { hybridMessageStore } from '../services/hybrid-message-store';

import { csvCell } from '../utils/csv';
const router = Router();

function isNonEmptyString(value: unknown, maxLength = 1000): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
}

function optionalString(value: unknown, maxLength = 1000): boolean {
  return value === undefined || value === null || (typeof value === 'string' && value.length <= maxLength);
}

// GET /api/messages - List all messages with filtering
router.get('/', async (req, res) => {
  try {
    const { 
      classification, 
      decision, 
      priority, 
      search, 
      limit = 50, 
      offset = 0 
    } = req.query;

    const result = await hybridMessageStore.getAll({
      classification: classification as string,
      decision: decision as string,
      priority: priority as string,
      search: search as string,
      limit: Number(limit),
      offset: Number(offset),
      userId: req.userId,
      jwt: req.supabaseToken
    });

    res.json({
      success: true,
      data: result.data,
      pagination: {
        total: result.total,
        limit: Number(limit),
        offset: Number(offset),
        hasMore: result.total > Number(offset) + Number(limit)
      },
      storage: hybridMessageStore.getStorageType()
    });
  } catch (error: any) {
    console.error('Error fetching messages:', error);
    res.status(500).json({ success: false, error: 'Failed to process message request' });
  }
});

// CSV cell escaping — quotes inside the value are doubled; values that
// begin with a spreadsheet formula character are prefixed with a single
// quote so a hostile sender cannot smuggle formula execution into a
// victim's exported spreadsheet.

// GET /api/messages/export - Download all of the user's messages as CSV or JSON
router.get('/export', async (req, res) => {
  try {
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const MAX_ROWS = 10000;

    const result = await hybridMessageStore.getAll({
      limit: MAX_ROWS,
      offset: 0,
      userId: req.userId,
      jwt: req.supabaseToken
    });

    const rows = result.data || [];
    const stamp = new Date().toISOString().slice(0, 10);

    if (format === 'csv') {
      const header = ['id', 'timestamp', 'sender', 'chat_name', 'classification', 'decision', 'priority', 'message_type', 'content'];
      const lines = [header.join(',')];
      for (const m of rows as any[]) {
        lines.push([
          m.id, m.timestamp || m.created_at || '', m.sender, m.chat_name,
          m.classification, m.decision, m.priority, m.message_type, m.content,
        ].map(csvCell).join(','));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="messages-${stamp}.csv"`);
      return res.send(lines.join('\n'));
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="messages-${stamp}.json"`);
    res.json({ exportedAt: new Date().toISOString(), count: rows.length, truncated: result.total > rows.length, messages: rows });
  } catch (error: any) {
    console.error('Error exporting messages:', error);
    res.status(500).json({ success: false, error: 'Failed to process message request' });
  }
});

// GET /api/messages/stats - Get message statistics
router.get('/stats', async (req, res) => {
  try {
    const stats = await hybridMessageStore.getStats(req.userId, req.supabaseToken);
    res.json({ success: true, data: stats, storage: hybridMessageStore.getStorageType() });
  } catch (error: any) {
    console.error('Error fetching stats:', error);
    res.status(500).json({ success: false, error: 'Failed to process message request' });
  }
});

// GET /api/messages/:id - Get single message
router.get('/:id', async (req, res) => {
  try {
    const msg = await hybridMessageStore.get(req.params.id, req.userId, req.supabaseToken);
    if (!msg) {
      return res.status(404).json({ success: false, error: 'Message not found' });
    }
    res.json({ success: true, data: msg, storage: hybridMessageStore.getStorageType() });
  } catch (error: any) {
    console.error('Error fetching message:', error);
    res.status(500).json({ success: false, error: 'Failed to process message request' });
  }
});

// POST /api/messages - Create new message
router.post('/', async (req, res) => {
  try {
    const {
      sender, chat_name, content, message_type = 'text',
      classification, decision, priority, ai_reasoning, metadata
    } = req.body;

    if (!isNonEmptyString(sender, 200) || !isNonEmptyString(content, 20000)) {
      return res.status(400).json({ success: false, error: 'sender and content must be non-empty strings' });
    }
    if (!optionalString(chat_name, 300) || !optionalString(message_type, 50) ||
        !optionalString(classification, 100) || !optionalString(decision, 100) ||
        !optionalString(priority, 50) || !optionalString(ai_reasoning, 5000) ||
        (metadata !== undefined && (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)))) {
      return res.status(400).json({ success: false, error: 'Invalid message field types' });
    }

    const newMsg = await hybridMessageStore.add({
      sender, chat_name, timestamp: new Date().toISOString(), content,
      message_type, classification, decision, priority, ai_reasoning,
      metadata: metadata || {}
    }, req.userId, req.supabaseToken);

    res.status(201).json({ success: true, data: newMsg, storage: hybridMessageStore.getStorageType() });
  } catch (error: any) {
    console.error('Error creating message:', error);
    res.status(500).json({ success: false, error: 'Failed to process message request' });
  }
});

// PATCH /api/messages/:id - Update message
router.patch('/:id', async (req, res) => {
  try {
    const updates = req.body;
    const allowedFields = ['classification', 'decision', 'priority', 'notion_page_id', 'ai_reasoning'];
    const filteredUpdates: any = {};
    for (const field of allowedFields) {
      if (updates[field] !== undefined) {
        if (!optionalString(updates[field], field === 'ai_reasoning' ? 5000 : 500)) {
          return res.status(400).json({ success: false, error: `Invalid type for ${field}` });
        }
        filteredUpdates[field] = updates[field];
      }
    }

    if (Object.keys(filteredUpdates).length === 0) {
      return res.status(400).json({ success: false, error: 'No valid fields to update' });
    }

    const updated = await hybridMessageStore.update(req.params.id, filteredUpdates, req.userId, req.supabaseToken);
    if (!updated) {
      return res.status(404).json({ success: false, error: 'Message not found' });
    }
    res.json({ success: true, data: updated, storage: hybridMessageStore.getStorageType() });
  } catch (error: any) {
    console.error('Error updating message:', error);
    res.status(500).json({ success: false, error: 'Failed to process message request' });
  }
});

// DELETE /api/messages/clear - Clear all messages
router.delete('/clear', async (req, res) => {
  try {
    const count = await hybridMessageStore.clearAll(req.userId, req.supabaseToken);
    res.json({ success: true, message: `Cleared ${count} messages`, count, storage: hybridMessageStore.getStorageType() });
  } catch (error: any) {
    console.error('Error clearing messages:', error);
    res.status(500).json({ success: false, error: 'Failed to process message request' });
  }
});

// DELETE /api/messages/:id - Delete message
router.delete('/:id', async (req, res) => {
  try {
    const deleted = await hybridMessageStore.delete(req.params.id, req.userId, req.supabaseToken);
    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Message not found' });
    }
    res.json({ success: true, message: 'Message deleted', storage: hybridMessageStore.getStorageType() });
  } catch (error: any) {
    console.error('Error deleting message:', error);
    res.status(500).json({ success: false, error: 'Failed to process message request' });
  }
});

// POST /api/messages/bulk - Bulk create messages
router.post('/bulk', async (req, res) => {
  try {
    const { messages } = req.body;
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ success: false, error: 'messages array is required' });
    }

    const results = [];
    if (messages.length > 500) {
      return res.status(400).json({ success: false, error: 'At most 500 messages can be imported at once' });
    }

    for (const msg of messages) {
      if (msg && typeof msg === 'object' && isNonEmptyString(msg.sender, 200) && isNonEmptyString(msg.content, 20000)) {
        const newMsg = await hybridMessageStore.add({
          sender: msg.sender, chat_name: msg.chat_name,
          timestamp: msg.timestamp || new Date().toISOString(),
          content: msg.content, message_type: msg.message_type || 'text',
          classification: msg.classification, decision: msg.decision,
          priority: msg.priority, ai_reasoning: msg.ai_reasoning,
          metadata: msg.metadata || {}
        }, req.userId, req.supabaseToken);
        results.push(newMsg);
      }
    }

    res.status(201).json({ success: true, data: results, count: results.length, storage: hybridMessageStore.getStorageType() });
  } catch (error: any) {
    console.error('Error bulk creating messages:', error);
    res.status(500).json({ success: false, error: 'Failed to process message request' });
  }
});

export default router;
