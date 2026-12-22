/**
 * AI Chat Routes — RAG-powered conversational AI
 *
 * Features:
 *  - Multi-keyword RAG retrieval across the FULL message database
 *  - Privacy-aware: filters out blocked-sender messages before AI sees them
 *  - Task CRUD: create / complete / delete / list tasks via natural language
 *  - Dynamic model selection with user preference endpoints
 *  - Auto-retry on AI errors (handled in ai-chat service)
 */

import { Router, Request, Response } from 'express';
import {
  chat,
  chatStream,
  getChatHistory,
  clearChatHistory,
  ensureChatHistoryLoaded,
  initChatAI,
  detectTaskIntent,
  detectDateQuery,
  AVAILABLE_MODELS,
  setUserModel,
  getUserModel,
  createSession,
  listSessionsFromDb,
  deleteSession,
  renameSession,
  getUserMemoryAll,
  loadUserMemory,
  saveUserMemoryFact,
  deleteUserMemoryFact,
  TaskActionResult,
  ModelId,
} from '../services/ai-chat';
import { hybridMessageStore } from '../services/hybrid-message-store';
import { hybridActionItems } from '../services/hybrid-action-items';
import { filterPrivateMessages } from '../services/privacy-filter';
import log from '../services/activity-log';
import { parseDeadline as parseNaturalDeadline } from '../classifier/deadline-parser';
import { localDateString } from '../services/local-date';

/** Access-control failures are client errors, not server faults: a blanket 500
 * both misleads monitoring and implies the server is broken when it is
 * correctly refusing a forged or stale session id. */
function sendChatError(res: Response, error: any, logMessage: string): void {
  const denied = typeof error?.message === 'string' && error.message.startsWith('Access denied');
  if (!denied) log.error(logMessage, error?.message);
  res.status(denied ? 403 : 500).json({
    success: false,
    error: denied ? error.message : 'Chat request failed',
  });
}

const router = Router();

const boundedString = (value: unknown, maxLength = 1000): value is string =>
  typeof value === 'string' && value.length <= maxLength;

const validSessionId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 100;

const validTitle = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 200;

const validModelOverride = (value: unknown): boolean =>
  value === undefined || value === null ||
  (typeof value === 'string' && AVAILABLE_MODELS.some(model => model.id === value));


// Initialize AI chat on module load
initChatAI();

// ── Per-user rate limiting ───────────────────────────────────────────────────

const RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute
const RATE_LIMIT_MAX       = 15;     // requests per minute per user

interface RateLimitEntry { count: number; resetAt: number; }
const rateLimitStore = new Map<string, RateLimitEntry>();

function checkRateLimit(userId: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const entry = rateLimitStore.get(userId);
  if (!entry || now >= entry.resetAt) {
    rateLimitStore.set(userId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.resetAt - now) / 1000) };
  }
  entry.count++;
  return { allowed: true, retryAfterSec: 0 };
}

// ── Stop words for keyword extraction ───────────────────────────────────────

const STOP_WORDS = new Set([
  'the','a','an','is','are','was','were','be','been','being','have','has','had',
  'do','does','did','will','would','could','should','may','might','shall','can',
  'to','of','in','for','on','with','at','by','from','as','into','through','during',
  'before','after','above','below','between','out','off','over','under','again',
  'further','then','once','here','there','when','where','why','how','all','each',
  'every','both','few','more','most','other','some','such','no','nor','not','only',
  'own','same','so','than','too','very','just','because','but','and','or','if',
  'while','about','what','which','who','whom','this','that','these','those','am',
  'it','its','my','your','his','her','our','their','me','him','us','them','i',
  'you','he','she','we','they','tell','show','find','get','give','bring','make',
  'know','take','see','look','think','want','need','use','try','ask','say','also',
  'well','much','many','like','please','help','let','still','really','actually',
  'anything','everything','something','nothing','recent','going',
]);

function extractKeywords(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2 && !STOP_WORDS.has(w));
}

// ── Task CRUD via chat ──────────────────────────────────────────────────────

async function handleTaskAction(
  query: string,
  userId: string,
  jwt?: string,
): Promise<TaskActionResult | null> {
  const intent = detectTaskIntent(query);

  if (intent.action === 'none') return null;

  try {
    switch (intent.action) {
      case 'create': {
        if (!intent.title) {
          return { action: 'none', error: 'Please specify a task title. Example: "Create task: Buy groceries"' };
        }
        // 'create task: submit report by friday' used to hardcode dueDate:null —
        // the deadline stayed as inert words in the title instead of becoming
        // an actual due date. Parse natural language out of the title.
        const parsedDeadline = parseNaturalDeadline(intent.title);
        const dueDateStr = (parsedDeadline.found && parsedDeadline.date)
          ? localDateString(parsedDeadline.date)
          : null;
        const item = await hybridActionItems.add({
          messageId: null,
          title: intent.title,
          description: null,
          sender: null,
          chatName: null,
          priority: (intent.priority as any) || 'medium',
          status: 'pending',
          category: (intent.category as any) || 'other',
          dueDate: dueDateStr,
          dueTime: null,
          tags: [],
          originalMessage: query,
          aiConfidence: 1.0,
          completedAt: null,
        }, userId, jwt);
        return { action: 'created', taskId: item.id, taskTitle: item.title };
      }

      case 'complete': {
        const { data: tasks } = await hybridActionItems.getAll({
          status: 'pending',
          userId,
          jwt,
          limit: 100,
        });
        const searchLower = (intent.searchTerm || '').toLowerCase();
        const matches = tasks.filter(t =>
          t.title.toLowerCase().includes(searchLower) ||
          (t.description && t.description.toLowerCase().includes(searchLower))
        );
        if (matches.length === 0) {
          return { action: 'none', error: `No pending task found matching "${intent.searchTerm}"` };
        }
        // Multi-match write actions must never silently mutate an arbitrary
        // task — the user cannot know the wrong one was completed. Refuse
        // with the matching titles so they can re-ask specifically.
        if (matches.length > 1) {
          const titles = matches.slice(0, 5).map(t => `"${t.title}"`).join(', ');
          return { action: 'none', error: `${matches.length} pending tasks match "${intent.searchTerm}": ${titles}. Which one did you mean?` };
        }
        const match = matches[0];
        const completed = await hybridActionItems.complete(match.id, userId, jwt);
        return {
          action: 'completed',
          taskId: match.id,
          taskTitle: completed?.title || match.title,
        };
      }

      case 'delete': {
        const { data: allTasks } = await hybridActionItems.getAll({
          userId,
          jwt,
          limit: 100,
        });
        const delSearch = (intent.searchTerm || '').toLowerCase();
        const delMatches = allTasks.filter(t =>
          t.title.toLowerCase().includes(delSearch) ||
          (t.description && t.description.toLowerCase().includes(delSearch))
        );
        if (delMatches.length === 0) {
          return { action: 'none', error: `No task found matching "${intent.searchTerm}"` };
        }
        if (delMatches.length > 1) {
          const titles = delMatches.slice(0, 5).map(t => `"${t.title}"`).join(', ');
          return { action: 'none', error: `${delMatches.length} tasks match "${intent.searchTerm}": ${titles}. Which one did you mean?` };
        }
        const delMatch = delMatches[0];
        await hybridActionItems.delete(delMatch.id, userId, jwt);
        return { action: 'deleted', taskId: delMatch.id, taskTitle: delMatch.title };
      }

      case 'list': {
        const { data: listTasks } = await hybridActionItems.getAll({
          userId,
          jwt,
          limit: 50,
        });
        // Date-qualified queries must honestly narrow the list — returning the
        // full list for 'due today' makes the answer wrong even when disclosed.
        const lq = query.toLowerCase();
        const localToday = new Date();
        const isoDay = (d: Date) => d.toISOString().slice(0, 10);
        let filtered = listTasks;
        let qualifier = '';
        if (/\boverdue\b/.test(lq)) {
          filtered = listTasks.filter((t: any) => t.dueDate && t.dueDate < isoDay(localToday) && t.status !== 'completed');
          qualifier = 'overdue';
        } else if (/\btoday\b/.test(lq)) {
          filtered = listTasks.filter((t: any) => t.dueDate && t.dueDate.slice(0, 10) === isoDay(localToday));
          qualifier = 'due today';
        } else if (/\btomorrow\b/.test(lq)) {
          const tm = new Date(localToday.getTime() + 86400000);
          filtered = listTasks.filter((t: any) => t.dueDate && t.dueDate.slice(0, 10) === isoDay(tm));
          qualifier = 'due tomorrow';
        } else if (/\bthis week\b/.test(lq)) {
          const weekEnd = new Date(localToday.getTime() + 7 * 86400000);
          filtered = listTasks.filter((t: any) => t.dueDate && t.dueDate.slice(0, 10) >= isoDay(localToday) && t.dueDate.slice(0, 10) <= isoDay(weekEnd));
          qualifier = 'due this week';
        }
        return {
          action: 'listed',
          taskTitle: filtered.length > 0
            ? filtered.map((t: any) => `• [${t.status}] ${t.title} (${t.priority})`).join('\n')
            : qualifier ? `No tasks ${qualifier}.` : 'No tasks found.',
        };
      }

      default:
        return null;
    }
  } catch (err: any) {
    // Internal storage/infrastructure errors would otherwise surface verbatim
    // in the user's WhatsApp conversation — log server-side, reply generically.
    console.error('Task action dispatch failed:', err.message);
    return { action: 'none', error: 'Task action failed — please try again' };
  }
}

// ══════════════════════════════════════════════════════════════════════════════
//  Routes
// ══════════════════════════════════════════════════════════════════════════════

/**
 * GET /api/chat/models
 * List available AI models and the user's current preference.
 */
router.get('/models', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const currentModel = getUserModel(userId);
    res.json({
      success: true,
      data: {
        models: AVAILABLE_MODELS,
        currentModel,
      },
    });
  } catch (error: any) {
    sendChatError(res, error, 'Chat route error');
  }
});

/**
 * PUT /api/chat/model
 * Set the user's preferred AI model.
 * Body: { modelId: string }
 */
router.put('/model', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const { modelId } = req.body;

    if (!modelId || typeof modelId !== 'string') {
      return res.status(400).json({ success: false, error: 'modelId is required' });
    }

    const ok = setUserModel(userId, modelId);
    if (!ok) {
      return res.status(400).json({
        success: false,
        error: `Invalid model. Available: ${AVAILABLE_MODELS.map(m => m.id).join(', ')}`,
      });
    }

    log.info('Model changed', `User ${userId} → ${modelId}`);
    res.json({ success: true, data: { modelId } });
  } catch (error: any) {
    sendChatError(res, error, 'Chat route error');
  }
});

/**
 * POST /api/chat
 * Send a message and receive an AI response.
 * Uses multi-keyword RAG retrieval + privacy filtering + task CRUD.
 *
 * Body: { message: string, modelId?: string }
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    const { message, modelId } = req.body;
    const userId = req.userId!;
    const jwt = req.supabaseToken;

    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      return res.status(400).json({ success: false, error: 'Message is required' });
    }

    if (message.length > 2000) {
      return res.status(400).json({ success: false, error: 'Message too long (max 2000 characters)' });
    }
    if (!validModelOverride(modelId)) {
      return res.status(400).json({ success: false, error: 'Invalid model override' });
    }

    log.info('AI Chat message', `"${message.slice(0, 50)}…"`);

    // ── Rate limiting ───────────────────────────────────────
    const rl = checkRateLimit(userId);
    if (!rl.allowed) {
      return res.status(429).json({
        success: false,
        error: `Too many requests. Please wait ${rl.retryAfterSec} seconds before trying again.`,
      });
    }

    // ── Task action detection ────────────────────────────────────────────
    const taskAction = await handleTaskAction(message.trim(), userId, jwt);

    // ── RAG Retrieval (D1 fix): keyword-filtered queries instead of 2000-row scan ──
    // Always load the 300 most-recent messages (fresh context), then supplement with
    // keyword-filtered search so relevant older messages are also included.
    const queryKeywords = extractKeywords(message.trim());
    const seen = new Set<string>();
    const allMessages: any[] = [];
    let totalInDb = 0;

    try {
      const { data: recent, total } = await hybridMessageStore.getAll({
        limit: 300,
        userId,
        jwt,
      });
      totalInDb = total;
      for (const m of recent) { seen.add(m.id); allMessages.push(m); }
    } catch { /* continue */ }

    // Keyword-filtered supplemental query for relevant older messages
    if (queryKeywords.length > 0) {
      try {
        const { data: kwMatches, total } = await hybridMessageStore.getAll({
          search: queryKeywords.slice(0, 6).join(' '),
          limit: 400,
          userId,
          jwt,
        });
        if (total > totalInDb) totalInDb = total;
        for (const m of kwMatches) {
          if (!seen.has(m.id)) { seen.add(m.id); allMessages.push(m); }
        }
      } catch { /* continue */ }
    }

    // ── Privacy filter: remove blocked-sender messages ───────────────────
    const safeMessages = await filterPrivateMessages(allMessages, userId, jwt);

    log.info('RAG retrieval (final)',
      `total=${safeMessages.length} | afterNewsletter+privacy | totalInDb=${totalInDb}`);

    // Resolve sessionId
    if (req.body.sessionId !== undefined && req.body.sessionId !== null && !validSessionId(req.body.sessionId)) {
      return res.status(400).json({ success: false, error: 'Invalid sessionId' });
    }
    let sessionId: string = req.body.sessionId || '';
    if (!sessionId) {
      const newSession = createSession(userId);
      sessionId = newSession.sessionId;
    } else {
      await ensureChatHistoryLoaded(sessionId, userId);
    }

    // ── AI Generation ────────────────────────────────────────────────────
    const modelOverride = modelId as ModelId | undefined;
    const chatResponse = await chat(message.trim(), safeMessages, userId, sessionId, totalInDb, modelOverride);

    // Attach every task-action outcome, including validation/storage failures.
    // Hiding action:'none' errors let the AI improvise success or silently drop
    // deterministic guidance; the helper now sanitizes internal failure text.
    if (taskAction) {
      chatResponse.message.taskAction = taskAction;
    }

    res.json({ success: true, data: chatResponse });
  } catch (error: any) {
    log.error('AI Chat error', error.message);
    sendChatError(res, error, 'Chat route error');
  }
});

/**
 * POST /api/chat/stream
 * Same as POST /api/chat but streams the response as Server-Sent Events.
 * Each event is a JSON chunk: `data: {"delta":"...",...}\n\n`
 * Final event: `data: {"done":true,"sources":[...],...}\n\n`
 */
router.post('/stream', async (req: Request, res: Response) => {
  try {
    const { message, modelId } = req.body;
    const userId = req.userId!;
    const jwt = req.supabaseToken;

    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      return res.status(400).json({ success: false, error: 'Message is required' });
    }
    if (message.length > 2000) {
      return res.status(400).json({ success: false, error: 'Message too long (max 2000 characters)' });
    }
    if (!validModelOverride(modelId)) {
      return res.status(400).json({ success: false, error: 'Invalid model override' });
    }

    const rl = checkRateLimit(userId);
    if (!rl.allowed) {
      return res.status(429).json({
        success: false,
        error: `Too many requests. Please wait ${rl.retryAfterSec} seconds before trying again.`,
      });
    }

    // Validate sessionId BEFORE the SSE headers go out: once flushHeaders()
    // runs, a res.status(400).json() crash-courses into "Cannot set headers
    // after they are sent", destroying the error path itself. An empty string
    // means "new session" by the frontend's contract and normalizes to absent.
    if (req.body.sessionId === '') req.body.sessionId = undefined;
    if (req.body.sessionId !== undefined && req.body.sessionId !== null && !validSessionId(req.body.sessionId)) {
      return res.status(400).json({ success: false, error: 'Invalid sessionId' });
    }

    // SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // Abort controller for client disconnect. IncomingMessage 'close' can fire
    // once the request body is fully consumed, so listen to the response socket.
    const abortCtrl = new AbortController();
    res.on('close', () => abortCtrl.abort());

    // Task action
    const taskAction = await handleTaskAction(message.trim(), userId, jwt);

    // Fetch messages (same D1-fixed logic as POST /)
    const queryKeywords = extractKeywords(message.trim());
    const seen = new Set<string>();
    const allMessages: any[] = [];
    let totalInDb = 0;

    try {
      const { data: recent, total } = await hybridMessageStore.getAll({ limit: 300, userId, jwt });
      totalInDb = total;
      for (const m of recent) { seen.add(m.id); allMessages.push(m); }
    } catch {}

    if (queryKeywords.length > 0) {
      try {
        const { data: kwMatches, total } = await hybridMessageStore.getAll({
          search: queryKeywords.slice(0, 6).join(' '), limit: 400, userId, jwt,
        });
        if (total > totalInDb) totalInDb = total;
        for (const m of kwMatches) { if (!seen.has(m.id)) { seen.add(m.id); allMessages.push(m); } }
      } catch {}
    }

    const safeMessages = await filterPrivateMessages(allMessages, userId, jwt);

    // Session — validation already happened before flushHeaders above.
    let sessionId: string = req.body.sessionId || '';
    if (!sessionId) {
      const newSession = createSession(userId);
      sessionId = newSession.sessionId;
    } else {
      await ensureChatHistoryLoaded(sessionId, userId);
    }

    const modelOverride = modelId as ModelId | undefined;

    await chatStream(
      message.trim(),
      safeMessages,
      userId,
      sessionId,
      totalInDb,
      modelOverride,
      (chunk) => {
        if (abortCtrl.signal.aborted) return;
        // Attach every task-action outcome to the done chunk, including
        // validation/storage failures; internal details are sanitized above.
        if ((chunk as any).done && taskAction) {
          (chunk as any).taskAction = taskAction;
        }
        res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      },
      abortCtrl.signal,
    );

    res.end();
  } catch (error: any) {
    log.error('AI Chat stream error', error.message);
    if (!res.headersSent) {
      sendChatError(res, error, 'Chat route error');
    } else {
      res.write(`data: ${JSON.stringify({ done: true, error: 'Chat request failed' })}\n\n`);
      res.end();
    }
  }
});

/**
 * GET /api/chat/sessions
 * List all sessions for the current user.
 */
router.get('/sessions', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const sessions = await listSessionsFromDb(userId);
    res.json({ success: true, data: sessions });
  } catch (error: any) {
    sendChatError(res, error, 'Chat route error');
  }
});

/**
 * POST /api/chat/sessions
 * Create a new chat session.
 */
router.post('/sessions', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const { title } = req.body;
    if (title !== undefined && title !== null && !validTitle(title)) {
      return res.status(400).json({ success: false, error: 'Invalid session title' });
    }
    const session = createSession(userId, validTitle(title) ? title.trim() : 'New Chat');
    res.json({ success: true, data: session });
  } catch (error: any) {
    sendChatError(res, error, 'Chat route error');
  }
});

/**
 * DELETE /api/chat/sessions/:id
 * Delete a session and its history.
 */
router.delete('/sessions/:id', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const ok = await deleteSession(req.params.id, userId);
    if (!ok) return res.status(403).json({ success: false, error: 'Session not found or access denied' });
    res.json({ success: true });
  } catch (error: any) {
    sendChatError(res, error, 'Chat route error');
  }
});

/**
 * PATCH /api/chat/sessions/:id
 * Rename a session.
 */
router.patch('/sessions/:id', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const { title } = req.body;
    if (!validTitle(title)) return res.status(400).json({ success: false, error: 'A valid bounded title is required' });
    const ok = renameSession(req.params.id, title.trim(), userId);
    if (!ok) return res.status(403).json({ success: false, error: 'Session not found or access denied' });
    res.json({ success: true });
  } catch (error: any) {
    sendChatError(res, error, 'Chat route error');
  }
});

/**
 * GET /api/chat/history
 * Retrieve history for a specific session.
 */
router.get('/history', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    if (req.query.sessionId !== undefined && typeof req.query.sessionId !== 'string') {
      return res.status(400).json({ success: false, error: 'sessionId must be a scalar string' });
    }
    const sessionId = (req.query.sessionId as string) || '';
    if (!validSessionId(sessionId)) {
      return res.status(400).json({ success: false, error: 'sessionId query param is required' });
    }
    await ensureChatHistoryLoaded(sessionId, userId);
    const history = getChatHistory(sessionId);
    res.json({
      success: true,
      data: { sessionId, messages: history, messageCount: history.length },
    });
  } catch (error: any) {
    sendChatError(res, error, 'Chat history error');
  }
});

/**
 * DELETE /api/chat/history
 * Clear history for a specific session.
 */
router.delete('/history', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    if (req.query.sessionId !== undefined && typeof req.query.sessionId !== 'string') {
      return res.status(400).json({ success: false, error: 'sessionId must be a scalar string' });
    }
    const sessionId = (req.query.sessionId as string) || '';
    if (!validSessionId(sessionId)) {
      return res.status(400).json({ success: false, error: 'sessionId query param is required' });
    }
    await clearChatHistory(sessionId, userId);
    res.json({ success: true, message: 'Conversation cleared' });
  } catch (error: any) {
    log.error('Clear chat history error', error.message);
    sendChatError(res, error, 'Chat route error');
  }
});

// ── Memory Management Endpoints ──────────────────────────────────────────────

/**
 * GET /api/chat/memory
 * List all remembered facts for the current user.
 */
router.get('/memory', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const facts = await getUserMemoryAll(userId);
    res.json({ success: true, data: { facts, count: facts.length } });
  } catch (error: any) {
    log.error('Get memory error', error.message);
    sendChatError(res, error, 'Chat route error');
  }
});

/**
 * POST /api/chat/memory
 * Manually save a memory fact. Body: { key: string, value: string }
 */
router.post('/memory', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    const { key, value } = req.body;
    if (!boundedString(key, 100) || !boundedString(value, 500) || key.trim().length === 0 || value.trim().length === 0) {
      return res.status(400).json({ success: false, error: 'Bounded non-empty string key and value are required' });
    }
    await saveUserMemoryFact(userId, key.trim().slice(0, 100), value.trim().slice(0, 500), 'manual');
    res.json({ success: true, message: `Saved: ${key} = ${value}` });
  } catch (error: any) {
    log.error('Save memory error', error.message);
    sendChatError(res, error, 'Chat route error');
  }
});

/**
 * DELETE /api/chat/memory
 * Clear all memory facts for the current user. Optional ?key=xxx to delete one.
 */
router.delete('/memory', async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    if (req.query.key !== undefined && typeof req.query.key !== 'string') {
      return res.status(400).json({ success: false, error: 'key must be a scalar string' });
    }
    const key = req.query.key as string | undefined;
    if (key) {
      await deleteUserMemoryFact(userId, key);
      res.json({ success: true, message: `Deleted memory fact: ${key}` });
    } else {
      // Clear all: load all facts and delete them one by one
      const facts = await getUserMemoryAll(userId);
      await Promise.all(facts.map(f => deleteUserMemoryFact(userId, f.key)));
      res.json({ success: true, message: `Cleared ${facts.length} memory facts` });
    }
  } catch (error: any) {
    log.error('Delete memory error', error.message);
    sendChatError(res, error, 'Chat route error');
  }
});

export default router;
