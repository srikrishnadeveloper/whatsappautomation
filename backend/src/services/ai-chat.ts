/**
 * AI Chat Service — Conversational AI over WhatsApp & Gmail messages
 *
 * Features:
 *  - Multi-turn conversation with memory across sessions
 *  - Long-term USER MEMORY: remembers name, preferences, language, contacts
 *  - Web search via Gemini Google Search grounding (real-time info)
 *  - Smart intent routing: inbox | web | general knowledge | task
 *  - Dynamic model selection: user picks or auto-selects
 *  - Task management: create / complete / delete tasks via chat
 *  - Privacy-aware: never exposes messages from blocked senders
 *  - Auto-retry on AI failures (up to 2 retries)
 *  - Corrupted document content filtering
 *  - Source citations with full media references
 *  - File analysis: documents, images
 */

import { GoogleGenerativeAI } from '@google/generative-ai';
import { randomUUID } from 'crypto';
import log from './activity-log';
import { ownerLocalDate, localOffsetMinutes } from './local-date';
import { supabase } from '../config/supabase';
import { encryptContent, decryptContent } from './encryption';
import { isDemoMode } from '../utils/demo-mode';

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY;

let genAI: GoogleGenerativeAI | null = null;

// ── Supported models ────────────────────────────────────────────────────────

export const AVAILABLE_MODELS = [
  { id: 'gemini-3.1-pro-preview',        label: 'Gemini 3.1 Pro',         tier: 'premium' },
  { id: 'gemini-3-flash-preview',        label: 'Gemini 3 Flash',         tier: 'fast'    },
  { id: 'gemini-3.1-flash-lite-preview', label: 'Gemini 3.1 Flash Lite',  tier: 'lite'    },
  { id: 'gemini-2.5-flash',              label: 'Gemini 2.5 Flash',       tier: 'fast'    },
] as const;

export type ModelId = typeof AVAILABLE_MODELS[number]['id'];

const DEFAULT_MODEL: ModelId = 'gemini-3-flash-preview';

// Per-user model preference: userId → modelId
const userModelPrefs = new Map<string, ModelId>();

export function setUserModel(userId: string, modelId: string): boolean {
  if (!AVAILABLE_MODELS.some(m => m.id === modelId)) return false;
  userModelPrefs.set(userId, modelId as ModelId);
  return true;
}

export function getUserModel(userId: string): ModelId {
  return userModelPrefs.get(userId) || DEFAULT_MODEL;
}

function getModelInstance(modelId: ModelId) {
  if (!genAI) return null;
  return genAI.getGenerativeModel({
    model: modelId,
    generationConfig: {
      maxOutputTokens: 4096,
    },
  });
}

// ── Types ───────────────────────────────────────────────────────────────────

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  sources?: ChatSource[];
  webSources?: WebSource[];
  suggestions?: string[];
  stats?: { messagesSearched: number; sourcesFound: number };
  /** Which model produced this response */
  model?: string;
  /** If we retried, how many attempts */
  retryCount?: number;
  /** Task action the AI performed */
  taskAction?: TaskActionResult;
  /** Query intent classification */
  intent?: QueryIntent;
}

export interface WebSource {
  title: string;
  uri: string;
  snippet?: string;
}

export type QueryIntent = 'inbox' | 'web' | 'general' | 'task' | 'memory';

export interface UserMemoryFact {
  key: string;
  value: string;
  confidence?: number;
  source?: string;
}

export interface ChatSource {
  messageId: string;
  sender: string;
  chatName: string;
  content: string;
  timestamp: string;
  matchReason: string;
  mediaType?: string | null;
  messageKey?: string | null;
  hasMedia?: boolean;
  documentName?: string | null;
  imageDescription?: string | null;
  documentSummary?: string | null;
}

export interface ChatResponse {
  message: ChatMessage;
  conversationId: string;
  sessionId: string;
  sessionTitle?: string;
}

export interface SessionMeta {
  sessionId: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string;
  messageCount: number;
}

export interface TaskActionResult {
  action: 'created' | 'completed' | 'deleted' | 'listed' | 'none';
  taskId?: string;
  taskTitle?: string;
  error?: string;
}

interface MessageData {
  id: string;
  sender: string;
  chat_name: string | null;
  content: string;
  timestamp: string;
  classification?: string | null;
  metadata?: any;
}

// ── Session store ──────────────────────────────────────────────────────────

const MAX_HISTORY = 60;
const MAX_SESSIONS_PER_USER = 50;

// sessionId → ChatMessage[]
const conversationStore = new Map<string, ChatMessage[]>();
// sessionId → SessionMeta
const sessionMetaStore  = new Map<string, SessionMeta>();
// userId → sessionId[] (newest first)
const userSessionsStore = new Map<string, string[]>();
// sessionId → messages pushed since last DB persist
const pendingPushCount  = new Map<string, number>();


function encryptOptionalText<T extends string | null | undefined>(value: T): T {
  return (typeof value === 'string' && value.length > 0 ? encryptContent(value) : value) as T;
}

function decryptOptionalText<T extends string | null | undefined>(value: T): T {
  return (typeof value === 'string' && value.length > 0 ? decryptContent(value) : value) as T;
}

function encodeChatMessageForStorage(msg: ChatMessage): ChatMessage {
  return {
    ...msg,
    content: encryptContent(msg.content),
    sources: msg.sources?.map(source => ({
      ...source,
      content: encryptContent(source.content || ''),
      matchReason: encryptOptionalText(source.matchReason),
      imageDescription: encryptOptionalText(source.imageDescription),
      documentSummary: encryptOptionalText(source.documentSummary),
    })),
    suggestions: msg.suggestions?.map(suggestion => encryptContent(suggestion)),
    taskAction: msg.taskAction ? {
      ...msg.taskAction,
      taskTitle: encryptOptionalText(msg.taskAction.taskTitle),
    } : msg.taskAction,
  };
}

function decodeChatMessageFromStorage(msg: ChatMessage): ChatMessage {
  return {
    ...msg,
    content: decryptContent(msg.content || ''),
    sources: msg.sources?.map(source => ({
      ...source,
      content: decryptContent(source.content || ''),
      matchReason: decryptOptionalText(source.matchReason),
      imageDescription: decryptOptionalText(source.imageDescription),
      documentSummary: decryptOptionalText(source.documentSummary),
    })),
    suggestions: msg.suggestions?.map(suggestion => decryptContent(suggestion)),
    taskAction: msg.taskAction ? {
      ...msg.taskAction,
      taskTitle: decryptOptionalText(msg.taskAction.taskTitle),
    } : msg.taskAction,
  };
}

function decodeChatMessages(messages: unknown): ChatMessage[] {
  return Array.isArray(messages) ? (messages as ChatMessage[]).map(decodeChatMessageFromStorage) : [];
}

function makeTitleFromMessage(msg: string): string {
  const clean = msg.trim().replace(/\s+/g, ' ');
  const words = clean.split(' ');
  return words.slice(0, 6).join(' ').slice(0, 50) + (words.length > 6 ? '…' : '');
}

// ── Session management ─────────────────────────────────────────────────────

export function createSession(userId: string, title = 'New Chat'): SessionMeta {
  const sessionId = randomUUID();
  const now = new Date().toISOString();
  const meta: SessionMeta = { sessionId, userId, title, createdAt: now, updatedAt: now, lastMessageAt: now, messageCount: 0 };
  sessionMetaStore.set(sessionId, meta);
  conversationStore.set(sessionId, []);
  if (!userSessionsStore.has(userId)) userSessionsStore.set(userId, []);
  userSessionsStore.get(userId)!.unshift(sessionId);
  persistSession(sessionId, userId, title, []);
  return meta;
}

export function listSessions(userId: string): SessionMeta[] {
  return (userSessionsStore.get(userId) || [])
    .map(id => sessionMetaStore.get(id))
    .filter(Boolean) as SessionMeta[];
}

export async function listSessionsFromDb(userId: string): Promise<SessionMeta[]> {
  if (!supabase) return listSessions(userId);
  try {
    const { data } = await supabase
      .from('ai_chat_history')
      .select('session_id,title,created_at,updated_at,last_message_at,messages')
      .eq('user_id', userId)
      .order('last_message_at', { ascending: false })
      .limit(MAX_SESSIONS_PER_USER);
    if (!data) return listSessions(userId);

    // Merge DB results with in-memory store
    const dbSessionIds = new Set<string>();
    const result: SessionMeta[] = [];
    for (const row of data) {
      dbSessionIds.add(row.session_id);
      const msgs: ChatMessage[] = decodeChatMessages(row.messages);
      const meta: SessionMeta = {
        sessionId: row.session_id,
        userId,
        title: row.title ? decryptContent(row.title) : 'New Chat',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        lastMessageAt: row.last_message_at || row.updated_at,
        messageCount: msgs.length,
      };
      // Hydrate in-memory cache if not already present
      if (!sessionMetaStore.has(row.session_id)) {
        sessionMetaStore.set(row.session_id, meta);
        conversationStore.set(row.session_id, msgs.slice(-MAX_HISTORY));
        if (!userSessionsStore.has(userId)) userSessionsStore.set(userId, []);
        const arr = userSessionsStore.get(userId)!;
        if (!arr.includes(row.session_id)) arr.push(row.session_id);
      } else {
        // Use in-memory meta (may be more recent than DB)
        const memMeta = sessionMetaStore.get(row.session_id)!;
        result.push(memMeta);
        continue;
      }
      result.push(meta);
    }
    // Also include any in-memory sessions not yet in DB (just created)
    const memSessions = listSessions(userId);
    for (const ms of memSessions) {
      if (!dbSessionIds.has(ms.sessionId)) result.unshift(ms);
    }
    return result;
  } catch { return listSessions(userId); }
}

export async function deleteSession(sessionId: string, userId?: string): Promise<boolean> {
  const meta = sessionMetaStore.get(sessionId);
  // Ownership must fail CLOSED: a missing userId is not a wildcard. Chat
  // history is private message data — the permissive reading turns any
  // future caller that forgets the argument into a cross-user delete.
  if (!userId) return false;
  if (meta && meta.userId !== userId) return false;

  let ownerUserId = meta?.userId;
  if (!meta) {
    if (!supabase) return false;
    try {
      const { data, error } = await supabase
        .from('ai_chat_history')
        .select('user_id')
        .eq('session_id', sessionId)
        .eq('user_id', userId)
        .maybeSingle();
      if (error || !data) return false;
      ownerUserId = data.user_id || userId;
    } catch {
      return false;
    }
  }

  if (supabase) {
    try {
      const { error } = await supabase
        .from('ai_chat_history')
        .delete()
        .eq('session_id', sessionId)
        .eq('user_id', userId);
      if (error) return false;
    } catch {
      return false;
    }
  }

  conversationStore.delete(sessionId);
  sessionMetaStore.delete(sessionId);
  if (ownerUserId) {
    const arr = userSessionsStore.get(ownerUserId) || [];
    userSessionsStore.set(ownerUserId, arr.filter(id => id !== sessionId));
  }
  return true;
}

export function renameSession(sessionId: string, title: string, userId?: string): boolean {
  const meta = sessionMetaStore.get(sessionId);
  if (!meta) return false;
  // Ownership fails closed here too — see deleteSession.
  if (!userId || meta.userId !== userId) return false;
  meta.title = title;
  // Use lightweight rename — does NOT update last_message_at so renamed sessions
  // stay at their natural position in the list (not promoted to top).
  persistRename(sessionId, meta.userId, title);
  return true;
}

// ── History helpers ────────────────────────────────────────────────────────

/** Load a session's history from Supabase (lazy, once per sessionId). userId enforced for isolation. */
export async function ensureChatHistoryLoaded(sessionId: string, userId?: string): Promise<void> {
  if (conversationStore.has(sessionId)) {
    // Verify ownership if already loaded
    const existingMeta = sessionMetaStore.get(sessionId);
    if (userId && existingMeta && existingMeta.userId !== userId) {
      throw new Error('Access denied: session belongs to another user');
    }
    return;
  }
  if (!supabase) {
    // In-memory mode can only trust sessions that were created in this process.
    // Do not let a caller mint or claim an arbitrary session id merely by using it.
    throw new Error('Access denied: unknown chat session');
  }
  try {
    let query = supabase
      .from('ai_chat_history')
      .select('messages,title,user_id,created_at,updated_at,last_message_at')
      .eq('session_id', sessionId);
    // Enforce user isolation at the DB level
    if (userId) query = query.eq('user_id', userId);
    const { data, error } = await query.maybeSingle();
    if (error) {
      // Privacy/integrity must fail closed: a temporary database error must not
      // convert an attacker-supplied session id into a writable empty session.
      throw new Error('Chat session ownership could not be verified');
    }
    if (!data) {
      throw new Error('Access denied: unknown chat session');
    }

    const msgs: ChatMessage[] = decodeChatMessages(data.messages).slice(-MAX_HISTORY);
    conversationStore.set(sessionId, msgs);
    sessionMetaStore.set(sessionId, {
      sessionId,
      userId: data.user_id || userId || '',
      title: data.title ? decryptContent(data.title) : 'New Chat',
      createdAt: data.created_at,
      updatedAt: data.updated_at,
      lastMessageAt: data.last_message_at || data.updated_at,
      messageCount: msgs.length,
    });
  } catch (error) {
    conversationStore.delete(sessionId);
    sessionMetaStore.delete(sessionId);
    throw error;
  }
}

function persistSession(sessionId: string, userId: string, title: string, messages: ChatMessage[]): void {
  if (!supabase) return;
  const now = new Date().toISOString();
  Promise.resolve(
    supabase.from('ai_chat_history').upsert({
      session_id: sessionId, user_id: userId,
      title: encryptContent(title),
      messages: messages.map(encodeChatMessageForStorage),
      updated_at: now, last_message_at: now,
    }, { onConflict: 'session_id' })
  ).then(() => {}).catch((err) => {
    log.error('persistSession failed', `session=${sessionId} error=${err?.message || err}`);
  });
}

/** Lightweight rename: updates title & updated_at only — does NOT touch last_message_at */
function persistRename(sessionId: string, userId: string, title: string): void {
  if (!supabase) return;
  const now = new Date().toISOString();
  Promise.resolve(
    supabase.from('ai_chat_history')
      .update({ title: encryptContent(title), updated_at: now })
      .eq('session_id', sessionId)
      .eq('user_id', userId)
  ).then(() => {}).catch((err) => {
    log.error('persistRename failed', `session=${sessionId} error=${err?.message || err}`);
  });
}

function getHistory(sessionId: string): ChatMessage[] {
  if (!conversationStore.has(sessionId)) conversationStore.set(sessionId, []);
  return conversationStore.get(sessionId)!;
}

function pushMessage(sessionId: string, msg: ChatMessage, userId: string): void {
  const history = getHistory(sessionId);
  history.push(msg);
  if (history.length > MAX_HISTORY) history.splice(0, history.length - MAX_HISTORY);

  const meta = sessionMetaStore.get(sessionId);
  if (meta && meta.userId !== userId) {
    throw new Error('Access denied: session belongs to another user');
  }
  const isFirstUserMsg = msg.role === 'user' && history.filter(m => m.role === 'user').length === 1;
  const title = (meta?.title && meta.title !== 'New Chat')
    ? meta.title
    : isFirstUserMsg ? makeTitleFromMessage(msg.content) : (meta?.title || 'New Chat');

  if (meta) {
    meta.title = title;
    meta.updatedAt = msg.timestamp;
    meta.lastMessageAt = msg.timestamp;
    meta.messageCount = history.length;
  }

  // D3: Only persist to DB on assistant messages (each turn = user+assistant → one write per turn).
  // Always persist the first user message so a new session appears in DB immediately.
  const count = (pendingPushCount.get(sessionId) || 0) + 1;
  pendingPushCount.set(sessionId, count);
  if (msg.role === 'assistant' || isFirstUserMsg) {
    pendingPushCount.set(sessionId, 0);
    persistSession(sessionId, userId, title, history);
  }
}

export function getChatHistory(sessionId: string): ChatMessage[] {
  return getHistory(sessionId);
}

export async function clearChatHistory(sessionId: string, userId?: string): Promise<void> {
  // Verify ownership before clearing
  const meta = sessionMetaStore.get(sessionId);
  if (userId && meta && meta.userId !== userId) {
    throw new Error('Access denied: session belongs to another user');
  }
  conversationStore.delete(sessionId);
  if (meta) { meta.messageCount = 0; meta.title = 'New Chat'; }
  if (!supabase) return;
  try {
    let query = supabase.from('ai_chat_history')
      .update({ messages: [], title: 'New Chat', updated_at: new Date().toISOString() })
      .eq('session_id', sessionId);
    if (userId) query = query.eq('user_id', userId);
    await query;
  } catch {}
}

// ── Initialization ──────────────────────────────────────────────────────────

export function initChatAI(): boolean {
  if (!GEMINI_API_KEY) {
    if (!isDemoMode()) log.warning('Gemini API key not found', 'AI Chat disabled');
    return false;
  }
  try {
    genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
    log.success('AI Chat initialized', `Models: ${AVAILABLE_MODELS.map(m => m.id).join(', ')}`);
    return true;
  } catch (error: any) {
    log.error('Failed to initialize AI Chat', error.message);
    return false;
  }
}

// ── User Memory System ────────────────────────────────────────────────────
// Persistent per-user facts extracted from conversations + explicit statements.
// Injected into every AI prompt so the AI always knows who it's talking to.

// In-memory cache: userId → {key → value}
const userMemoryCache = new Map<string, Record<string, string>>();

export async function loadUserMemory(userId: string): Promise<Record<string, string>> {
  if (userMemoryCache.has(userId)) return userMemoryCache.get(userId)!;
  if (!supabase) return {};
  try {
    const { data } = await supabase
      .from('user_memory')
      .select('key,value')
      .eq('user_id', userId)
      .limit(50);
    const mem: Record<string, string> = {};
    for (const row of (data || [])) mem[row.key] = row.value ? decryptContent(row.value) : row.value;
    userMemoryCache.set(userId, mem);
    return mem;
  } catch { return {}; }
}

export async function saveUserMemoryFact(userId: string, key: string, value: string, source = 'chat'): Promise<void> {
  const mem = userMemoryCache.get(userId) || {};
  mem[key] = value;
  userMemoryCache.set(userId, mem);
  if (!supabase) return;
  try {
    await supabase.from('user_memory').upsert(
      { user_id: userId, key, value: encryptContent(value), source, updated_at: new Date().toISOString() },
      { onConflict: 'user_id,key' }
    );
  } catch {}
}

export async function deleteUserMemoryFact(userId: string, key: string): Promise<void> {
  const mem = userMemoryCache.get(userId) || {};
  delete mem[key];
  userMemoryCache.set(userId, mem);
  if (!supabase) return;
  try {
    await supabase.from('user_memory').delete().eq('user_id', userId).eq('key', key);
  } catch {}
}

export async function getUserMemoryAll(userId: string): Promise<UserMemoryFact[]> {
  const mem = await loadUserMemory(userId);
  return Object.entries(mem).map(([key, value]) => ({ key, value }));
}

/** Asynchronously extract user facts from a conversation turn and persist them. */
async function extractAndSaveMemory(userId: string, userQuery: string, aiReply: string): Promise<void> {
  if (!genAI) return;
  const model = genAI.getGenerativeModel({ model: 'gemini-3.1-flash-lite-preview' as ModelId });
  try {
    const prompt = `Extract 0-5 personal facts the USER explicitly stated about themselves from this message.
Only extract facts the user said: their name, language they speak, their job/workplace, where they live, preferences, timezone, or similar personal context.
Do NOT extract facts about other people, do NOT hallucinate.
If nothing is extractable, return {}.

User's message: "${userQuery.slice(0, 400)}"

Return ONLY valid JSON, no prose: {"fact_key": "fact_value"}
where fact_key examples: user_name, user_language, user_location, user_job, user_timezone, preference_response_style, frequent_contact_X`;
    const result = await model.generateContent(prompt);
    const text = result.response.text().trim();
    const match = text.match(/\{[^}]*\}/);
    if (!match) return;
    const facts: Record<string, string> = JSON.parse(match[0]);
    for (const [k, v] of Object.entries(facts)) {
      if (k && v && typeof v === 'string' && v.length < 200) {
        await saveUserMemoryFact(userId, k, v, 'extracted');
        log.info('Memory saved', `user=${userId} key=${k}`);
      }
    }
  } catch {}
}

function buildMemorySection(memory: Record<string, string>): string {
  const entries = Object.entries(memory);
  if (entries.length === 0) return '';
  const lines = entries.slice(0, 20).map(([k, v]) => {
    const label = k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    return `  - ${label}: ${v}`;
  }).join('\n');
  return `\nUSER PROFILE (facts you know about this user — use naturally in your answers):\n${lines}\n`;
}

// ── Query Intent Detection ────────────────────────────────────────────────
// Classifies what the user wants: search their inbox, search the web,
// answer from AI knowledge, manage tasks, or update their memory profile.

const WEB_SIGNALS   = /\b(news|latest|current events|today's news|stock price|weather|sports score|match result|trending|who is|what is [a-z]|how do|how does|how to|meaning of|definition|translate|convert|calculate|formula|recipe|tutorial|best way|explain|difference between|when was|where is|why is|wikipedia|search for)\b/i;
const INBOX_SIGNALS = /\b(message|messages|whatsapp|gmail|email|sent|received|wrote|said|asked|replied|chat|group|forward|document|file|pdf|photo|image|video|attachment|shared|somebody|someone sent|contact|inbox|unread|recent messages|latest messages|new messages|conversation|thread)\b|anything from|anything about|any message|tell me about messages|show me messages|what did .+ (say|send|write)|who sent/i;
const MEMORY_SIGNALS = /\b(remember (that|me|my|i am|i'm)|my name is|i am from|i live in|i work at|i speak|call me|update my|forget (that|my|me)|what do you know about me|about me|my preference|my profile)\b/i;

export function detectQueryIntent(query: string, inboxCandidateCount = 0): QueryIntent {
  // Task operations take priority
  if (detectTaskIntent(query).action !== 'none') return 'task';
  // Explicit memory management
  if (MEMORY_SIGNALS.test(query)) return 'memory';
  // Has strong inbox references OR inbox search returned good results
  if (INBOX_SIGNALS.test(query) || inboxCandidateCount > 3) return 'inbox';
  // Needs live web data
  if (WEB_SIGNALS.test(query)) return 'web';
  // Short queries with no inbox results → likely general knowledge
  if (inboxCandidateCount === 0) return 'general';
  return 'inbox';
}

// ── Web Search via Gemini Google Search Grounding ─────────────────────────
// Uses Gemini's native google_search tool to retrieve real-time information.

export async function searchWeb(
  userQuery: string,
  conversationHistory: ChatMessage[],
  memory: Record<string, string>,
  modelId: ModelId,
): Promise<{ reply: string; webSources: WebSource[]; suggestions: string[] }> {
  if (!genAI) return { reply: 'AI not available.', webSources: [], suggestions: [] };

  const memSection = buildMemorySection(memory);
  const histLines = conversationHistory.slice(-6).map(h =>
    h.role === 'user' ? `User: ${h.content.slice(0, 300)}` : `Assistant: ${h.content.slice(0, 300)}`
  ).join('\n');

  const prompt = `You are Mindline AI — a smart, helpful assistant.
Today: ${ownerLocalDate(0)}
${memSection}
${histLines ? `Recent conversation:\n${histLines}\n` : ''}
User's question: ${userQuery}

Instructions:
- Give a thorough, well-organized answer using the latest information available
- Use markdown: **bold** for key terms, bullet points for lists, > for quotes
- If citing data, mention the source
- Be precise with numbers, dates, prices — don't approximate
- After your main answer, add a JSON block with follow-up suggestions

End your response with this JSON on a new line:
{"suggestions": ["follow-up 1", "follow-up 2", "follow-up 3"]}`;

  try {
    // Use Google Search grounding for real-time info
    const modelWithSearch = (genAI as any).getGenerativeModel({
      model: modelId,
      tools: [{ googleSearch: {} }],
    });
    const result = await modelWithSearch.generateContent(prompt);
    const response = await result.response;
    const text: string = response.text();

    // Extract grounding metadata (web sources)
    const groundingMeta = (response as any).candidates?.[0]?.groundingMetadata;
    const webSources: WebSource[] = ((groundingMeta?.groundingChunks || []) as any[])
      .map(c => ({ title: c.web?.title || '', uri: c.web?.uri || '' }))
      .filter(s => s.uri);

    // Try to extract suggestions JSON from end of response
    let reply = text;
    let suggestions: string[] = [];
    const sugMatch = text.match(/\{[\s\S]*"suggestions"[\s\S]*\}/);
    if (sugMatch) {
      try {
        const parsed = JSON.parse(sugMatch[0]);
        suggestions = (parsed.suggestions || []).slice(0, 4);
        reply = text.slice(0, text.indexOf(sugMatch[0])).trim();
      } catch {}
    }
    if (!reply) reply = text;

    return { reply, webSources, suggestions };
  } catch (err: any) {
    log.error('Web search failed, falling back to model knowledge', err.message);
    // Fallback: answer from model training data without grounding
    try {
      const fallbackModel = getModelInstance(modelId) || getModelInstance('gemini-3-flash-preview' as ModelId);
      if (!fallbackModel) throw new Error('No model');
      const result2 = await fallbackModel.generateContent(prompt);
      const text2 = result2.response.text();
      return { reply: text2, webSources: [], suggestions: [] };
    } catch {
      return { reply: 'I could not retrieve information for this question. Please try again.', webSources: [], suggestions: [] };
    }
  }
}

// ── Handle Memory Updates ─────────────────────────────────────────────────

async function handleMemoryUpdate(userId: string, userQuery: string): Promise<string> {
  // Extract explicit facts the user is telling us to remember
  const rememberMatch = userQuery.match(/remember\s+(?:that\s+)?(.+)/i);
  const myNameIs = userQuery.match(/(?:my name is|call me|i am|i'm)\s+([A-Za-z]+)/i);
  const iLiveIn = userQuery.match(/(?:i live in|i am from|i'm from)\s+(.+?)(?:\.|$)/i);
  const iWorkAt = userQuery.match(/(?:i work at|i work for|i'm at)\s+(.+?)(?:\.|$)/i);
  const iSpeak = userQuery.match(/(?:i speak|my language is)\s+(.+?)(?:\.|$)/i);

  const saved: string[] = [];

  if (myNameIs) { await saveUserMemoryFact(userId, 'user_name', myNameIs[1], 'explicit'); saved.push(`your name (${myNameIs[1]})`); }
  if (iLiveIn) { await saveUserMemoryFact(userId, 'user_location', iLiveIn[1].trim(), 'explicit'); saved.push(`location (${iLiveIn[1].trim()})`); }
  if (iWorkAt) { await saveUserMemoryFact(userId, 'user_job', iWorkAt[1].trim(), 'explicit'); saved.push(`workplace (${iWorkAt[1].trim()})`); }
  if (iSpeak) { await saveUserMemoryFact(userId, 'user_language', iSpeak[1].trim(), 'explicit'); saved.push(`language (${iSpeak[1].trim()})`); }
  if (rememberMatch && saved.length === 0) {
    await saveUserMemoryFact(userId, `note_${Date.now()}`, rememberMatch[1].trim(), 'explicit');
    saved.push(`note: "${rememberMatch[1].trim()}"`);
  }

  if (saved.length > 0) {
    return `Got it! I've saved to your profile: ${saved.join(', ')}. I'll remember this in all future conversations.`;
  }
  return 'I\'ve noted that. If you\'d like me to remember specific facts about you, say "My name is..." or "Remember that..."';
}

// ── Sync keyword extraction ────────────────────────────────────────────────

const AI_STOP_WORDS = new Set([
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

function extractKeywordsSync(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2 && !AI_STOP_WORDS.has(w));
}

// ── Date-aware query detection ───────────────────────────────────────────────

interface DateRange { dateFrom: string; dateTo: string; }

// Owner-local day arithmetic: the owner lives in IST (configurable), but the
// server runs UTC. Server-local midnight boundaries filter the wrong calendar
// day for the owner — before 05:30 IST the UTC date is still yesterday, so
// "what did I miss today" would silently scan the wrong day. The same file
// already tells the model the owner-local date; the filter must agree with it.
function ownerLocalParts(now: Date): { y: number; m: number; d: number; dow: number } {
  const shifted = new Date(now.getTime() + localOffsetMinutes() * 60000);
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth(),
    d: shifted.getUTCDate(),
    dow: shifted.getUTCDay(),
  };
}

// UTC instants bounding one owner-local calendar day. Date.UTC handles
// month/year overflow, so day arithmetic is safe on any offset.
function ownerDayRange(y: number, m: number, d: number): { startMs: number; endMs: number } {
  const startMs = Date.UTC(y, m, d) - localOffsetMinutes() * 60000;
  return { startMs, endMs: startMs + 24 * 3600 * 1000 - 1 };
}

function detectDateQuery(query: string): DateRange | null {
  const q = query.toLowerCase();
  const now = new Date();
  const { y, m, d, dow } = ownerLocalParts(now);
  const today = ownerDayRange(y, m, d);
  const endOfToday = new Date(today.endMs).toISOString();

  if (/\btoday\b/.test(q)) {
    return { dateFrom: new Date(today.startMs).toISOString(), dateTo: endOfToday };
  }
  if (/\byesterday\b/.test(q)) {
    const r = ownerDayRange(y, m, d - 1);
    return { dateFrom: new Date(r.startMs).toISOString(), dateTo: new Date(r.endMs).toISOString() };
  }
  if (/\bthis\s+week\b/.test(q)) {
    const start = ownerDayRange(y, m, d - dow);
    return { dateFrom: new Date(start.startMs).toISOString(), dateTo: endOfToday };
  }
  if (/\blast\s+week\b/.test(q)) {
    const end = ownerDayRange(y, m, d - dow - 1);
    const start = ownerDayRange(y, m, d - dow - 7);
    return { dateFrom: new Date(start.startMs).toISOString(), dateTo: new Date(end.endMs).toISOString() };
  }
  if (/\bthis\s+month\b/.test(q)) {
    const start = ownerDayRange(y, m, 1);
    return { dateFrom: new Date(start.startMs).toISOString(), dateTo: endOfToday };
  }
  const lastN = q.match(/\blast\s+(\d+)\s+days?\b/);
  if (lastN) {
    const n = parseInt(lastN[1], 10);
    const start = ownerDayRange(y, m, d - n);
    return { dateFrom: new Date(start.startMs).toISOString(), dateTo: endOfToday };
  }
  return null;
}

export { detectDateQuery };
export type { DateRange };

// ── Content cleaning: filter corrupted/binary doc content ───────────────────

const CORRUPTED_PATTERNS = [
  /appears?\s+to\s+be\s+a?\s*corrupted/i,
  /unreadable\s+(word|pdf|document|file)/i,
  /consists?\s+of\s+binary\s+data/i,
  /not\s+directly\s+interpretable\s+as\s+text/i,
  /no\s+extractable\s+key\s+text/i,
  /binary\s+data\s+and\s+xml\s+structures/i,
  /content\s+consists?\s+of\s+binary/i,
  /PK[\x00-\x09]/,
  /[\x00-\x08\x0E-\x1F]{5,}/,
];

function isCorruptedContent(text: string): boolean {
  return CORRUPTED_PATTERNS.some(p => p.test(text));
}

function cleanMessageContent(msg: MessageData): MessageData {
  let content = msg.content;
  // If the content is a corrupted-doc description, replace with just the filename
  if (isCorruptedContent(content)) {
    const fileName = msg.metadata?.document?.fileName;
    content = fileName
      ? `[Document: ${fileName}] (content not extractable)`
      : '[Document received — content not extractable]';
  }
  // Clean metadata too
  if (msg.metadata?.documentAnalysis?.summary && isCorruptedContent(msg.metadata.documentAnalysis.summary)) {
    msg = {
      ...msg,
      metadata: {
        ...msg.metadata,
        documentAnalysis: {
          ...msg.metadata.documentAnalysis,
          summary: 'Document content could not be extracted.',
        },
      },
    };
  }
  return { ...msg, content };
}

// ── Task intent detection ───────────────────────────────────────────────────

interface TaskIntent {
  action: 'create' | 'complete' | 'delete' | 'list' | 'none';
  title?: string;
  priority?: string;
  category?: string;
  taskId?: string;
  searchTerm?: string;
}

function detectTaskIntent(query: string): TaskIntent {
  const q = query.toLowerCase().trim();

  // Create
  if (/^(create|add|make|new)\s+(a\s+)?(?:(?:urgent|high|medium|low|work|study|personal)\s+)*(task|todo|to-do|action\s*item)/i.test(q)) {
    // Extract the title after optional priority/category words such as
    // "create urgent study task: ...".
    const titleMatch = query.match(/(?:create|add|make|new)\s+(?:a\s+)?(?:(?:urgent|high|medium|low|work|study|personal)\s+)*(?:task|todo|to-do|action\s*item)\s*[:\-—]?\s*(.+)/i);
    const title = titleMatch?.[1]?.trim();
    const priority = /urgent/i.test(q) ? 'urgent' : /high/i.test(q) ? 'high' : /low/i.test(q) ? 'low' : 'medium';
    const category = /work/i.test(q) ? 'work' : /study/i.test(q) ? 'study' : /personal/i.test(q) ? 'personal' : 'other';
    return { action: 'create', title, priority, category };
  }

  // Complete
  if (/^(complete|finish|done|mark\s+(as\s+)?(done|complete|finished))\s/i.test(q)) {
    const term = query.replace(/^(complete|finish|done|mark\s+(as\s+)?(done|complete|finished))\s*/i, '').trim();
    return { action: 'complete', searchTerm: term };
  }

  // Delete
  if (/^(delete|remove|cancel)\s+(the\s+)?(task|todo|to-do|action\s*item)/i.test(q)) {
    const term = query.replace(/^(delete|remove|cancel)\s+(the\s+)?(task|todo|to-do|action\s*item)\s*/i, '').trim();
    return { action: 'delete', searchTerm: term };
  }

  // List — verb-led forms plus natural question forms. Without these the
  // backend's own suggestion chips ("Find my tasks", "What tasks are due
  // today?") misroute to inbox search and answer with no-evidence text.
  if (/^(list|show|view|get|find)\s+(all\s+)?(my\s+)?(recent\s+|pending\s+|new\s+|open\s+|active\s+|current\s+)?(tasks|todos|to-dos|action\s*items)/i.test(q)) {
    return { action: 'list' };
  }
  if (/^(?:what|which)\s+tasks?\s+(?:are|do|is|am)\b/i.test(q)
    || /^(?:what|which)\s+(?:are|is)\s+(?:my\s+|the\s+)?tasks\b/i.test(q)) {
    return { action: 'list' };
  }

  return { action: 'none' };
}

// ── Pre-filter ──────────────────────────────────────────────────────────────

/**
 * PASS 1 filter — search all messages for keyword matches, return top hits.
 * Optionally pre-filters by a date range before keyword matching.
 */
function searchByKeywords(keywords: string[], messages: MessageData[], limit = 300, dateRange?: DateRange | null, padContext = true): MessageData[] {
  // Pre-filter by date range if provided (B5/E11 fix)
  const pool = dateRange ? (() => {
    const from = new Date(dateRange.dateFrom).getTime();
    const to   = new Date(dateRange.dateTo).getTime();
    return messages.filter(m => {
      const t = new Date(m.timestamp).getTime();
      return t >= from && t <= to;
    });
  })() : messages;

  if (keywords.length === 0) return pool.slice(-limit);

  const results: Array<{ msg: MessageData; hits: number }> = [];
  for (const m of pool) {
    const blob = [
      m.sender, m.chat_name ?? '', m.content,
      m.metadata?.document?.fileName ?? '',
      m.metadata?.imageAnalysis?.description ?? '',
      m.metadata?.imageAnalysis?.extractedText ?? '',
      m.metadata?.documentAnalysis?.summary ?? '',
      m.metadata?.documentAnalysis?.extractedText ?? '',
      m.metadata?.documentAnalysis?.topics?.join(' ') ?? '',
      m.metadata?.documentAnalysis?.keyEntities?.join(' ') ?? '',
      m.metadata?.documentAnalysis?.documentType ?? '',
    ].join(' ').toLowerCase();

    let hits = 0;
    for (const kw of keywords) {
      if (blob.includes(kw)) hits++;
    }
    if (hits > 0) results.push({ msg: m, hits });
  }

  // Sort by hit count desc, then by recency for ties
  results.sort((a, b) =>
    b.hits !== a.hits
      ? b.hits - a.hits
      : new Date(b.msg.timestamp).getTime() - new Date(a.msg.timestamp).getTime()
  );

  const top = results.slice(0, limit).map(r => r.msg);

  // If we got fewer than 30 hits, pad with the most recent messages so AI
  // always has some context (handles brand-new messages not yet indexed)
  if (padContext && top.length < 30 && !dateRange) {
    const topIds = new Set(top.map(m => m.id));
    const recent = pool
      .slice()
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .filter(m => !topIds.has(m.id))
      .slice(0, 30 - top.length);
    top.push(...recent);
  }

  // Always return oldest→newest so Gemini reads in time order
  top.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  return top;
}


// Re-rank retrieved candidates by actual keyword overlap for offline display.
// The candidate list is ordered oldest→newest for the AI prompt and padded
// with recent-but-unmatched messages; neither property is acceptable when the
// list itself is presented to the user as "relevant messages".
export function rankForFallback(keywords: string[], messages: MessageData[]): MessageData[] {
  const scored: Array<{ msg: MessageData; hits: number }> = [];
  for (const m of messages) {
    const blob = [
      m.sender, m.chat_name ?? '', m.content,
      m.metadata?.document?.fileName ?? '',
      m.metadata?.imageAnalysis?.description ?? '',
      m.metadata?.imageAnalysis?.extractedText ?? '',
      m.metadata?.documentAnalysis?.summary ?? '',
      m.metadata?.documentAnalysis?.extractedText ?? '',
      m.metadata?.documentAnalysis?.topics?.join(' ') ?? '',
      m.metadata?.documentAnalysis?.keyEntities?.join(' ') ?? '',
    ].join(' ').toLowerCase();
    let hits = 0;
    for (const kw of keywords) {
      if (kw && blob.includes(kw)) hits++;
    }
    if (hits > 0) scored.push({ msg: m, hits });
  }
  scored.sort((a, b) =>
    b.hits !== a.hits
      ? b.hits - a.hits
      : new Date(b.msg.timestamp).getTime() - new Date(a.msg.timestamp).getTime()
  );
  return scored.map(r => r.msg);
}

function prioritizeDirectEvidence(userQuery: string, evidence: MessageData[]): MessageData[] {
  const queryKeywords = extractKeywordsSync(userQuery);
  if (queryKeywords.length <= 1 || evidence.length === 0) return evidence;

  const scored = evidence.map(message => {
    const blob = [message.sender, message.chat_name || '', message.content].join(' ').toLowerCase();
    const hits = queryKeywords.reduce((count, keyword) => count + (blob.includes(keyword) ? 1 : 0), 0);
    return { message, hits };
  });
  const maxHits = Math.max(...scored.map(entry => entry.hits));
  return maxHits > 1
    ? scored.filter(entry => entry.hits === maxHits).map(entry => entry.message)
    : evidence;
}

// Meta inbox queries ("show all my messages") carry no keywords, so evidence
// filtering can never match them — the product's own suggestion chip would
// always answer with no-evidence text. Answer them with a deterministic
// listing of the actual recent inbox instead.
function isInboxOverviewQuery(q: string): boolean {
  const t = q.trim();
  return /^(show|list|view|get|see|read)\s+(all\s+)?(my\s+)?(recent\s+|new\s+|latest\s+|today's\s+|unread\s+)?(messages|inbox|chats|texts|conversations)\s*[.!?]?$/i.test(t)
    || /^what('s| is)\s+(in\s+)?my\s+(inbox|messages)/i.test(t);
}

function buildInboxOverview(messages: MessageData[]): string {
  if (!messages.length) {
    return 'Your inbox is empty — no messages have been captured yet.';
  }
  const newest = messages.slice()
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 8);
  const lines = newest.map(m => {
    const preview = m.content.length > 110 ? `${m.content.slice(0, 110)}…` : m.content;
    const where = m.chat_name ? ` in **${m.chat_name}**` : '';
    return `- **${m.sender}**${where}: "${preview}"`;
  });
  return `Here are your **${newest.length}** most recent messages (of ${messages.length} captured):

${lines.join('\n')}

_AI synthesis is unavailable in this demo environment, so this is a deterministic inbox listing rather than a generated summary._`;
}

function buildExtractiveFallback(userQuery: string, evidence: MessageData[]): string {
  if (evidence.length === 0) {
    return `I couldn't find direct message evidence for "${userQuery}". Try a sender name, deadline phrase, file name or topic keyword.`;
  }

  const newestFirst = evidence.slice().sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const primary = newestFirst[0];
  const quote = primary.content.length > 220 ? `${primary.content.slice(0, 220)}…` : primary.content;
  const chatName = primary.chat_name || 'direct chat';
  const suggestedTask = primary.metadata?.suggestedTask;

  let reply = `I found **${evidence.length}** direct evidence ${evidence.length === 1 ? 'match' : 'matches'}. The clearest one is from **${primary.sender}** in **${chatName}**:

> ${quote}`;
  if (suggestedTask) {
    reply += `

**Extracted next move:** ${suggestedTask}`;
  }
  if (newestFirst.length > 1) {
    reply += `

Other matching evidence:
${newestFirst.slice(1, 3).map(m => `- **${m.sender}**: "${m.content.slice(0, 110)}${m.content.length > 110 ? '…' : ''}"`).join('\n')}`;
  }
  reply += `

_AI synthesis is unavailable in this demo environment, so this answer is extractive evidence rather than a generated summary._`;
  return reply;
}
// ── Build message context ───────────────────────────────────────────────────

function fmtTs(ts: string): string {
  try {
    const d = new Date(ts);
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) +
      ' at ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
  } catch { return ts.slice(0, 16); }
}

/** human-readable relative age: "just now", "2 hours ago", "3 days ago", etc. */
function fmtRelative(ts: string): string {
  try {
    const diffMs = Date.now() - new Date(ts).getTime();
    if (diffMs < 0) return 'just now';
    const mins = Math.floor(diffMs / 60_000);
    if (mins < 2)  return 'just now';
    if (mins < 60) return `${mins} min ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24)  return `${hrs} hour${hrs > 1 ? 's' : ''} ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7)  return `${days} day${days > 1 ? 's' : ''} ago`;
    const weeks = Math.floor(days / 7);
    if (weeks < 5) return `${weeks} week${weeks > 1 ? 's' : ''} ago`;
    const months = Math.floor(days / 30);
    return `${months} month${months > 1 ? 's' : ''} ago`;
  } catch { return ''; }
}

function buildMessageContext(messages: MessageData[]): string {
  return messages.map((m, i) => {
    const ts = fmtTs(m.timestamp);
    const rel = fmtRelative(m.timestamp);
    const mediaType = m.metadata?.mediaType;
    let line = `[${i}] FROM: ${m.sender} | CHAT: ${m.chat_name || 'DM'} | TIME: ${ts} (${rel})`;
    if (mediaType) line += ` | TYPE: ${mediaType.toUpperCase()}`;

    // Full content — don't truncate short messages, give AI max useful data
    const contentDisplay = m.content.length > 1200 ? m.content.slice(0, 1200) + '…' : m.content;
    line += `\nCONTENT: ${contentDisplay}`;

    // ── Document/File info — critical for file queries ──
    if (m.metadata?.document?.fileName) {
      const doc = m.metadata.document;
      line += `\nFILE: "${doc.fileName}" (${doc.mimeType || 'unknown'})`;
      if (doc.fileSize) line += ` [${Math.round(doc.fileSize/1024)}KB]`;
      if (doc.pageCount) line += ` [${doc.pageCount} pages]`;
    }

    // ── Image analysis — full description + OCR text ──
    if (m.metadata?.imageAnalysis?.description) {
      line += `\nIMAGE_DESCRIPTION: ${m.metadata.imageAnalysis.description}`;
    }
    if (m.metadata?.imageAnalysis?.extractedText) {
      line += `\nIMAGE_OCR_TEXT: ${m.metadata.imageAnalysis.extractedText}`;
    }

    // ── Document analysis — full summary + topics + entities ──
    if (m.metadata?.documentAnalysis) {
      const da = m.metadata.documentAnalysis;
      if (da.summary && !isCorruptedContent(da.summary)) {
        line += `\nDOC_SUMMARY: ${da.summary}`;
      }
      if (da.extractedText && !isCorruptedContent(da.extractedText)) {
        line += `\nDOC_KEY_TEXT: ${da.extractedText.slice(0, 800)}`;
      }
      if (da.topics?.length) {
        line += `\nDOC_TOPICS: ${da.topics.join(', ')}`;
      }
      if (da.keyEntities?.length) {
        line += `\nDOC_ENTITIES: ${da.keyEntities.join(', ')}`;
      }
      if (da.documentType) {
        line += `\nDOC_TYPE: ${da.documentType}`;
      }
    }

    // ── Media key for download reference ──
    if (m.metadata?.messageKey) {
      line += `\nMEDIA_KEY: ${m.metadata.messageKey}`;
    }

    return line;
  }).join('\n---\n');
}

// ── Build prompt ────────────────────────────────────────────────────────────

function buildConversationPrompt(
  userQuery: string,
  history: ChatMessage[],
  messageContext: string,
  candidateCount: number,
  totalMessages: number,
  memorySection = ''
): string {
  // Keep last 16 turns for better follow-up context (B1 fix)
  const recentHistory = history.slice(-16);

  // IMPORTANT: Strip verbose content from AI responses in history.
  // AI responses quote inbox messages — if we send them back verbatim the AI can
  // mistake stale recycled quotes for fresh inbox data → message confusion.
  let conversationSection = '';
  if (recentHistory.length > 0) {
    const histLines = recentHistory.map(h => {
      if (h.role === 'user') {
        return `USER_ASKED: ${h.content.slice(0, 500)}`;
      } else {
        // For AI turns: 500 chars to preserve enough context for follow-up questions (B1 fix)
        const brief = h.content.replace(/\*\*/g, '').slice(0, 500);
        return `AI_REPLIED: ${brief}${h.content.length > 500 ? '...' : ''}`;
      }
    }).join('\n');
    conversationSection =
      '\nPRIOR CONVERSATION TURNS (for follow-up context ONLY — these are NOT inbox messages):\n' +
      histLines + '\n';
  }

  return `You are Mindline AI — a smart personal assistant with full access to the user's WhatsApp and Gmail inbox.
You can read every message, document, image, and attachment they've received.

TODAY: ${ownerLocalDate(0)}
DATABASE: ${totalMessages} total messages | ${candidateCount} relevant messages shown below
${memorySection}${conversationSection}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
INBOX DATA (sorted oldest → newest — bottom entries = most recent)
Each entry has: [index] FROM | CHAT | TIME (relative age)
Fields: CONTENT, FILE, IMAGE_DESCRIPTION, IMAGE_OCR_TEXT, DOC_SUMMARY, DOC_KEY_TEXT, DOC_TOPICS, DOC_ENTITIES, DOC_TYPE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
${messageContext}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

USER: "${userQuery}"

INSTRUCTIONS:
1. ANSWER FROM THE INBOX DATA ABOVE — this is the user's real inbox. Search every field (CONTENT, FILE, IMAGE_DESCRIPTION, IMAGE_OCR_TEXT, DOC_SUMMARY, DOC_KEY_TEXT, DOC_ENTITIES).
2. For "recent" / "latest" / "new" queries → entries near the BOTTOM are newest. Check relative ages.
3. For file/document queries → look at FILE, DOC_SUMMARY, DOC_KEY_TEXT, DOC_TYPE fields. Report: filename (bold), sender, time, and what the doc contains.
4. For image queries → look at IMAGE_DESCRIPTION and IMAGE_OCR_TEXT. Describe what the image shows and any text found in it.
5. ALWAYS cite: **sender name**, chat/group name, and when it was sent (relative time like "2 hours ago").
6. If a message has both text content AND a file/image, mention both.
7. Use markdown: **bold** names and filenames, bullet points for lists, > blockquotes for quoting messages.
8. If quoting a message, use the exact content — don't paraphrase.
9. If the user asks about a document's contents, use DOC_SUMMARY and DOC_KEY_TEXT to explain what's in it.
10. NEVER say "I couldn't find anything" if there ARE matching entries above — re-read the data carefully.
11. If there are truly 0 relevant entries shown above (empty INBOX DATA), tell the user honestly "I don't see any matching messages in your inbox" and suggest refining their search or checking spelling. Do NOT make up fake messages.
12. Prior conversation turns are for context only — do NOT treat old AI replies as inbox data.
13. Keep answers focused and organized. Lead with the most important finding.

Respond ONLY with this JSON (no text outside):
{
  "reply": "Your markdown-formatted answer. Bold sender names, filenames. Cite relative times. Use bullet points for multiple items. Quote key content with > blockquotes when helpful.",
  "suggestions": ["follow-up question 1", "follow-up question 2", "follow-up question 3", "follow-up question 4"]
}`;  // B3: sourceIndices removed — match-based sources computed after reply
}

/**
 * Build a streaming-optimised prompt that does NOT require JSON output.
 * The AI responds in plain markdown so chunks can be sent directly to the client
 * without showing raw JSON wrapper to the user during streaming.
 */
function buildStreamingPrompt(
  userQuery: string,
  history: ChatMessage[],
  messageContext: string,
  candidateCount: number,
  totalMessages: number,
  memorySection = ''
): string {
  const recentHistory = history.slice(-16);

  let conversationSection = '';
  if (recentHistory.length > 0) {
    const histLines = recentHistory.map(h => {
      if (h.role === 'user') {
        return `USER_ASKED: ${h.content.slice(0, 500)}`;
      } else {
        const brief = h.content.replace(/\*\*/g, '').slice(0, 500);
        return `AI_REPLIED: ${brief}${h.content.length > 500 ? '...' : ''}`;
      }
    }).join('\n');
    conversationSection =
      '\nPRIOR CONVERSATION TURNS (for follow-up context ONLY — these are NOT inbox messages):\n' +
      histLines + '\n';
  }

  return `You are Mindline AI — a smart personal assistant with full access to the user's WhatsApp and Gmail inbox.
You can read every message, document, image, and attachment they've received.

TODAY: ${ownerLocalDate(0)}
DATABASE: ${totalMessages} total messages | ${candidateCount} relevant messages shown below
${memorySection}${conversationSection}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
INBOX DATA (sorted oldest → newest — bottom entries = most recent)
Each entry has: [index] FROM | CHAT | TIME (relative age)
Fields: CONTENT, FILE, IMAGE_DESCRIPTION, IMAGE_OCR_TEXT, DOC_SUMMARY, DOC_KEY_TEXT, DOC_TOPICS, DOC_ENTITIES, DOC_TYPE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
${messageContext}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

USER: "${userQuery}"

INSTRUCTIONS:
1. ANSWER FROM THE INBOX DATA ABOVE — this is the user's real inbox. Search every field (CONTENT, FILE, IMAGE_DESCRIPTION, IMAGE_OCR_TEXT, DOC_SUMMARY, DOC_KEY_TEXT, DOC_ENTITIES).
2. For "recent" / "latest" / "new" queries → entries near the BOTTOM are newest. Check relative ages.
3. For file/document queries → look at FILE, DOC_SUMMARY, DOC_KEY_TEXT, DOC_TYPE fields. Report: filename (bold), sender, time, and what the doc contains.
4. For image queries → look at IMAGE_DESCRIPTION and IMAGE_OCR_TEXT. Describe what the image shows and any text found in it.
5. ALWAYS cite: **sender name**, chat/group name, and when it was sent (relative time like "2 hours ago").
6. If a message has both text content AND a file/image, mention both.
7. Use markdown formatting: **bold** for names and filenames, bullet points for lists, > blockquotes for quoting messages.
8. If quoting a message, use the exact content — don't paraphrase.
9. If the user asks about a document's contents, use DOC_SUMMARY and DOC_KEY_TEXT to explain what's in it.
10. NEVER say "I couldn't find anything" if there ARE matching entries above — re-read the data carefully.
11. If there are truly 0 relevant entries shown above (empty INBOX DATA), tell the user honestly "I don't see any matching messages in your inbox" and suggest refining their search or checking spelling. Do NOT make up fake messages.
12. Prior conversation turns are for context only — do NOT treat old AI replies as inbox data.
13. Keep answers focused and organized. Lead with the most important finding.

Respond directly in markdown. Do NOT wrap your response in JSON or code blocks. Just write the answer naturally using markdown formatting.`;
}

/**
 * Generate follow-up suggestions based on the query intent and reply content.
 * This replaces the JSON-embedded suggestions for streaming mode.
 */
function generateSuggestions(userQuery: string, reply: string, intent: QueryIntent): string[] {
  const q = userQuery.toLowerCase();

  if (intent === 'task') {
    return ['Show all my tasks', 'What tasks are due today?', 'Create a new task', 'Mark tasks as complete'];
  }
  if (intent === 'web') {
    return ['Tell me more about this', 'Search for related topics', 'Summarize the key points', 'What else is trending?'];
  }
  if (intent === 'memory') {
    return ['What do you know about me?', 'Update my preferences', 'Forget everything about me'];
  }

  // Intent-based defaults for inbox queries
  if (q.includes('file') || q.includes('document') || q.includes('pdf') || q.includes('image') || q.includes('photo')) {
    return ['Show more files', 'Find recent documents', 'What images were sent?', 'Summarize this document'];
  }
  if (q.includes('summar') || q.includes('today') || q.includes('overview')) {
    return ['Show yesterday\'s summary', 'What tasks came up?', 'Any urgent messages?', 'Who messaged me?'];
  }
  if (q.includes('task') || q.includes('todo') || q.includes('deadline') || q.includes('action')) {
    return ['Show all tasks', 'What\'s most urgent?', 'Tasks from this week', 'Create a reminder'];
  }

  // Generic follow-ups
  return ['Tell me more', 'Show recent messages', 'Find tasks & action items', 'Summarize today'];
}

// ── Main chat function ──────────────────────────────────────────────────────

let messageIdCounter = 0;
function genId(): string { return `chat-${Date.now()}-${++messageIdCounter}`; }

export { detectTaskIntent, isInboxOverviewQuery };
export type { TaskIntent };

export async function chat(
  userQuery: string,
  messages: MessageData[],
  userId: string,
  sessionId: string,
  totalInDb: number = 0,
  modelOverride?: ModelId
): Promise<ChatResponse> {
  if (!genAI) initChatAI();

  const totalMessages = totalInDb || messages.length;
  const modelId = modelOverride || getUserModel(userId);

  // 1. Store user message
  const userMsg: ChatMessage = {
    id: genId(),
    role: 'user',
    content: userQuery,
    timestamp: new Date().toISOString(),
  };
  pushMessage(sessionId, userMsg, userId);

  // 2. Clean all messages (filter corrupted content)
  const cleanedMessages = messages.map(cleanMessageContent);

  // 3. SINGLE-PASS SEARCH (B4/D4 fix: removed Gemini pre-call to halve latency)
  //    Extract keywords synchronously, detect date range, then search messages.
  const keywords = extractKeywordsSync(userQuery);
  const dateRange = detectDateQuery(userQuery);
  log.info('Keyword extraction (sync)', `query="${userQuery.slice(0,40)}" → [${keywords.join(', ')}]${dateRange ? ` DATE:${dateRange.dateFrom.slice(0,10)}→${dateRange.dateTo.slice(0,10)}` : ''}`);

  let candidates: MessageData[];
  if (keywords.length > 0 || dateRange) {
    candidates = searchByKeywords(keywords, cleanedMessages, 300, dateRange);
  } else {
    // No keywords — fall back to most recent 300 messages
    candidates = cleanedMessages
      .slice()
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 300)
      .reverse();
  }

  // The generative prompt can receive padded recent context, but a no-AI
  // evidence answer must only count strict keyword/date matches. Otherwise
  // every query appears to "match" the whole inbox.
  const strictEvidence = (keywords.length > 0 || dateRange)
    ? prioritizeDirectEvidence(userQuery, searchByKeywords(keywords, cleanedMessages, 300, dateRange, false))
    : candidates;

  // 4. Load user memory + detect intent
  const memory = await loadUserMemory(userId);
  const memSection = buildMemorySection(memory);
  const intent = detectQueryIntent(userQuery, candidates.length);

  // 4a. Handle explicit memory commands — no AI model needed
  if (intent === 'memory') {
    const memReply = await handleMemoryUpdate(userId, userQuery);
    const memMsg: ChatMessage = {
      id: genId(),
      role: 'assistant',
      content: memReply,
      timestamp: new Date().toISOString(),
      sources: [],
      suggestions: ['What do you know about me?', 'Update my preferences', 'Forget everything about me'],
      stats: { messagesSearched: 0, sourcesFound: 0 },
      model: modelId,
      intent: 'memory',
    };
    pushMessage(sessionId, memMsg, userId);
    const memTitle = sessionMetaStore.get(sessionId)?.title;
    return { message: memMsg, conversationId: sessionId, sessionId, sessionTitle: memTitle };
  }

  // 4b. Handle web search OR general knowledge queries via Gemini grounding
  if (intent === 'web' || intent === 'general') {
    const historyForWeb = getHistory(sessionId);
    const { reply: webReply, webSources, suggestions: webSuggestions } = await searchWeb(
      userQuery, historyForWeb.slice(0, -1), memory, modelId
    );
    const webMsg: ChatMessage = {
      id: genId(),
      role: 'assistant',
      content: webReply,
      timestamp: new Date().toISOString(),
      sources: [],
      webSources,
      suggestions: webSuggestions,
      stats: { messagesSearched: 0, sourcesFound: webSources.length },
      model: modelId,
      intent: intent === 'web' ? 'web' : 'general',
    };
    pushMessage(sessionId, webMsg, userId);
    extractAndSaveMemory(userId, userQuery, webReply).catch(() => {});
    const webTitle = sessionMetaStore.get(sessionId)?.title;
    return { message: webMsg, conversationId: sessionId, sessionId, sessionTitle: webTitle };
  }

  // 5. If no AI available, return a basic response
  const model = getModelInstance(modelId);
  if (!model) {
    const offlineRanked = rankForFallback(extractKeywordsSync(userQuery), strictEvidence);
    const offlineShown = offlineRanked.length > 0 ? offlineRanked : [];
    const fallbackMsg: ChatMessage = {
      id: genId(),
      role: 'assistant',
      content: intent === 'task'
        ? 'AI generation is currently unavailable, but this task command was interpreted locally. The deterministic task result is shown below; no messages were sent to an AI provider.'
        : isInboxOverviewQuery(userQuery)
          ? buildInboxOverview(cleanedMessages)
          : buildExtractiveFallback(userQuery, offlineShown),
      timestamp: new Date().toISOString(),
      sources: intent === 'task' ? [] : offlineShown.slice(0, 5).map(m => buildSource(m, 'Keyword match')),
      suggestions: ['Show all my messages', 'Find recent tasks', 'Summarize today\'s messages'],
      stats: { messagesSearched: totalMessages, sourcesFound: offlineShown.length },
      model: modelId,
    };
    pushMessage(sessionId, fallbackMsg, userId);
    const fallbackTitle = sessionMetaStore.get(sessionId)?.title;
    return { message: fallbackMsg, conversationId: sessionId, sessionId, sessionTitle: fallbackTitle };
  }

  // 5. Attempt AI generation with auto-retry
  const MAX_RETRIES = 2;
  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const messageContext = buildMessageContext(candidates);
      const history = getHistory(sessionId);
      const prompt = buildConversationPrompt(userQuery, history.slice(0, -1), messageContext, candidates.length, totalMessages, memSection);

      // Use a different model on retry if premium fails
      const retryModelId = attempt > 0
        ? (modelId === 'gemini-3.1-pro-preview' ? 'gemini-3-flash-preview' as ModelId : 'gemini-2.5-flash' as ModelId)
        : modelId;
      const activeModel = attempt > 0 ? getModelInstance(retryModelId) || model : model;

      const result = await activeModel.generateContent(prompt);
      const response = await result.response;
      const text = response.text();

      // Parse JSON
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('Could not parse AI response as JSON');
      const parsed = JSON.parse(jsonMatch[0]);

      // B3: Match-based sources — find candidates whose sender/chat name appears in the reply
      // This is reliable because the AI is instructed to name senders when citing messages.
      const replyLower = (parsed.reply || '').toLowerCase();
      const seenSourceIds = new Set<string>();
      const sources: ChatSource[] = candidates
        .filter(m => {
          const senderLower = (m.sender || '').toLowerCase();
          const chatLower   = (m.chat_name || '').toLowerCase();
          return (senderLower.length > 2 && replyLower.includes(senderLower)) ||
                 (chatLower.length   > 2 && replyLower.includes(chatLower));
        })
        .slice(0, 8)
        .map(m => buildSource(m, 'Mentioned in response'))
        .filter(s => {
          const key = s.messageKey || s.messageId;
          if (key && seenSourceIds.has(key)) return false;
          if (key) seenSourceIds.add(key);
          return true;
        });

      const assistantMsg: ChatMessage = {
        id: genId(),
        role: 'assistant',
        content: parsed.reply || 'I processed your request but couldn\'t generate a response.',
        timestamp: new Date().toISOString(),
        sources,
        suggestions: (parsed.suggestions || []).slice(0, 4),
        stats: { messagesSearched: totalMessages, sourcesFound: sources.length },
        model: attempt > 0 ? retryModelId : modelId,
        retryCount: attempt > 0 ? attempt : undefined,
        intent,
      };

      pushMessage(sessionId, assistantMsg, userId);
      // Background memory extraction — fire-and-forget
      extractAndSaveMemory(userId, userQuery, parsed.reply || '').catch(() => {});
      log.info('AI Chat response',
        `model=${attempt > 0 ? retryModelId : modelId} | query="${userQuery.slice(0, 40)}" | sources=${sources.length} | total=${totalMessages}`);

      const sessionTitle = sessionMetaStore.get(sessionId)?.title;
      return { message: assistantMsg, conversationId: sessionId, sessionId, sessionTitle };

    } catch (error: any) {
      lastError = error;
      log.error(`AI Chat attempt ${attempt + 1}/${MAX_RETRIES + 1} failed`, error.message);
      if (attempt < MAX_RETRIES) {
        // Brief delay before retry
        await new Promise(r => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  }

  // All retries exhausted
  const errorMsg: ChatMessage = {
    id: genId(),
    role: 'assistant',
    content: `I ran into an error and tried ${MAX_RETRIES + 1} times but couldn't recover: *${lastError?.message}*. Please try again or use a different model.`,
    timestamp: new Date().toISOString(),
    sources: [],
    suggestions: ['Try a simpler question', 'Switch to a faster model', 'Show recent messages'],
    stats: { messagesSearched: totalMessages, sourcesFound: 0 },
    model: modelId,
    retryCount: MAX_RETRIES,
  };
  pushMessage(sessionId, errorMsg, userId);
  const errTitle = sessionMetaStore.get(sessionId)?.title;
  return { message: errorMsg, conversationId: sessionId, sessionId, sessionTitle: errTitle };
}

// ── Streaming chat function ─────────────────────────────────────────────────

export type StreamChunk =
  | { delta: string; done: false }
  | { done: true; sources: ChatSource[]; webSources?: WebSource[]; suggestions: string[]; stats: { messagesSearched: number; sourcesFound: number }; sessionId: string; sessionTitle?: string; model: string; intent?: QueryIntent };

export async function chatStream(
  userQuery: string,
  messages: MessageData[],
  userId: string,
  sessionId: string,
  totalInDb: number,
  modelOverride: ModelId | undefined,
  onChunk: (chunk: StreamChunk) => void,
  signal?: AbortSignal,
): Promise<void> {
  if (!genAI) initChatAI();

  const totalMessages = totalInDb || messages.length;
  const modelId = modelOverride || getUserModel(userId);

  // Store user message
  const userMsg: ChatMessage = {
    id: genId(),
    role: 'user',
    content: userQuery,
    timestamp: new Date().toISOString(),
  };
  pushMessage(sessionId, userMsg, userId);

  // Clean & search
  const cleanedMessages = messages.map(cleanMessageContent);
  const keywords = extractKeywordsSync(userQuery);
  const dateRange = detectDateQuery(userQuery);

  let candidates: MessageData[];
  if (keywords.length > 0 || dateRange) {
    candidates = searchByKeywords(keywords, cleanedMessages, 300, dateRange);
  } else {
    candidates = cleanedMessages.slice().sort((a, b) =>
      new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    ).slice(0, 300).reverse();
  }

  const strictEvidence = (keywords.length > 0 || dateRange)
    ? prioritizeDirectEvidence(userQuery, searchByKeywords(keywords, cleanedMessages, 300, dateRange, false))
    : candidates;

  // Load memory + detect intent
  const streamMemory = await loadUserMemory(userId);
  const streamMemSection = buildMemorySection(streamMemory);
  const streamIntent = detectQueryIntent(userQuery, candidates.length);

  // Handle memory commands in stream mode
  if (streamIntent === 'memory') {
    const memReply = await handleMemoryUpdate(userId, userQuery);
    const memMsg: ChatMessage = {
      id: genId(), role: 'assistant', content: memReply,
      timestamp: new Date().toISOString(), sources: [], webSources: [],
      suggestions: ['What do you know about me?', 'Update my preferences', 'Forget everything about me'],
      stats: { messagesSearched: 0, sourcesFound: 0 }, model: modelId, intent: 'memory',
    };
    pushMessage(sessionId, memMsg, userId);
    onChunk({ delta: memReply, done: false });
    const mTitle = sessionMetaStore.get(sessionId)?.title;
    onChunk({ done: true, sources: [], webSources: [], suggestions: memMsg.suggestions!, stats: memMsg.stats!, sessionId, sessionTitle: mTitle, model: modelId, intent: 'memory' });
    return;
  }

  // Handle web search OR general knowledge queries in stream mode
  if (streamIntent === 'web' || streamIntent === 'general') {
    const historyForWebStream = getHistory(sessionId);
    const { reply: webReply, webSources, suggestions: webSuggestions } = await searchWeb(
      userQuery, historyForWebStream.slice(0, -1), streamMemory, modelId
    );
    const intentLabel = streamIntent === 'web' ? 'web' : 'general';
    const webMsg: ChatMessage = {
      id: genId(), role: 'assistant', content: webReply,
      timestamp: new Date().toISOString(), sources: [], webSources,
      suggestions: webSuggestions,
      stats: { messagesSearched: 0, sourcesFound: webSources.length }, model: modelId, intent: intentLabel,
    };
    pushMessage(sessionId, webMsg, userId);
    extractAndSaveMemory(userId, userQuery, webReply).catch(() => {});
    onChunk({ delta: webReply, done: false });
    const wTitle = sessionMetaStore.get(sessionId)?.title;
    onChunk({ done: true, sources: [], webSources, suggestions: webSuggestions, stats: webMsg.stats!, sessionId, sessionTitle: wTitle, model: modelId, intent: intentLabel });
    return;
  }

  const model = getModelInstance(modelId);
  if (!model) {
    const taskIntent = streamIntent === 'task';
    const fallbackRanked = taskIntent ? [] : rankForFallback(extractKeywordsSync(userQuery), strictEvidence);
    const fallbackShown = fallbackRanked.length > 0 ? fallbackRanked : [];
    const sources = taskIntent ? [] : fallbackShown.slice(0, 5).map(m => buildSource(m, 'Keyword match'));
    const fallbackReply = taskIntent
      ? 'AI generation is currently unavailable, but this task command was interpreted locally. The deterministic task result is shown below; no messages were sent to an AI provider.'
      : buildExtractiveFallback(userQuery, fallbackShown);
    const fallbackMsg: ChatMessage = {
      id: genId(),
      role: 'assistant',
      content: fallbackReply,
      timestamp: new Date().toISOString(),
      sources,
      suggestions: ['Summarize today', 'Find my tasks', 'Create task: Review release notes'],
      stats: { messagesSearched: taskIntent ? 0 : totalMessages, sourcesFound: taskIntent ? 0 : fallbackRanked.length },
      model: modelId,
      intent: streamIntent,
    };
    pushMessage(sessionId, fallbackMsg, userId);
    onChunk({ delta: fallbackReply, done: false });
    const fallbackTitle = sessionMetaStore.get(sessionId)?.title;
    onChunk({ done: true, sources, webSources: [], suggestions: fallbackMsg.suggestions!, stats: fallbackMsg.stats!, sessionId, sessionTitle: fallbackTitle, model: modelId, intent: streamIntent });
    return;
  }

  const history = getHistory(sessionId);
  const messageContext = buildMessageContext(candidates);
  // Use streaming-optimised prompt (plain markdown output, no JSON wrapper)
  const prompt = buildStreamingPrompt(userQuery, history.slice(0, -1), messageContext, candidates.length, totalMessages, streamMemSection);

  // Try streaming with retry on failure
  const STREAM_MAX_RETRIES = 2;
  let lastStreamError: Error | null = null;

  for (let attempt = 0; attempt <= STREAM_MAX_RETRIES; attempt++) {
    try {
      const retryModelId = attempt > 0
        ? (modelId === 'gemini-3.1-pro-preview' ? 'gemini-3-flash-preview' as ModelId : 'gemini-2.5-flash' as ModelId)
        : modelId;
      const activeModel = attempt > 0 ? (getModelInstance(retryModelId) || model) : model;
      if (attempt > 0) log.info('chatStream retry', `attempt=${attempt} model=${retryModelId}`);

      const result = await activeModel.generateContentStream(prompt);
      let fullText = '';

      for await (const chunk of result.stream) {
        if (signal?.aborted) break;
        const delta = chunk.text();
        if (delta) {
          fullText += delta;
          onChunk({ delta, done: false });
        }
      }

      // The streamed text is already plain markdown (no JSON wrapper to parse)
      const reply = fullText.trim();

      // Match-based sources — find candidates whose sender/chat name appears in the reply
      const replyLower = reply.toLowerCase();
      const seenIds = new Set<string>();
      const sources: ChatSource[] = candidates
        .filter(m => {
          const s = (m.sender || '').toLowerCase();
          const c = (m.chat_name || '').toLowerCase();
          return (s.length > 2 && replyLower.includes(s)) || (c.length > 2 && replyLower.includes(c));
        })
        .slice(0, 8)
        .map(m => buildSource(m, 'Mentioned in response'))
        .filter(s => {
          const k = s.messageKey || s.messageId;
          if (k && seenIds.has(k)) return false;
          if (k) seenIds.add(k);
          return true;
        });

      // Generate suggestions based on intent (no JSON parsing needed)
      const suggestions = generateSuggestions(userQuery, reply, streamIntent);

      const usedModel = attempt > 0 ? retryModelId : modelId;
      const assistantMsg: ChatMessage = {
        id: genId(),
        role: 'assistant',
        content: reply,
        timestamp: new Date().toISOString(),
        sources,
        suggestions,
        stats: { messagesSearched: totalMessages, sourcesFound: sources.length },
        model: usedModel,
        intent: streamIntent,
      };
      pushMessage(sessionId, assistantMsg, userId);
      extractAndSaveMemory(userId, userQuery, reply).catch(() => {});

      const sessionTitle = sessionMetaStore.get(sessionId)?.title;
      onChunk({ done: true, sources, webSources: [], suggestions, stats: assistantMsg.stats!, sessionId, sessionTitle, model: usedModel, intent: streamIntent });
      return; // success — exit retry loop

    } catch (err: any) {
      if (signal?.aborted) return;
      lastStreamError = err;
      log.error('chatStream attempt failed', `attempt=${attempt} error=${err.message}`);
      if (attempt < STREAM_MAX_RETRIES) continue; // retry with fallback model
    }
  }

  // All retries exhausted — send error response with more helpful message
  log.error('chatStream all retries failed', lastStreamError?.message || 'unknown');
  const errDetail = lastStreamError?.message || 'Unknown error';
  onChunk({
    delta: `I wasn't able to generate a response after ${STREAM_MAX_RETRIES + 1} attempts. Error: *${errDetail}*\n\nPlease try again or switch to a different model.`,
    done: false,
  });
  onChunk({ done: true, sources: [], suggestions: ['Try again', 'Switch to Gemini 3 Flash', 'Show recent messages'], stats: { messagesSearched: totalMessages, sourcesFound: 0 }, sessionId, model: modelId });
}

// ── Helper: build a ChatSource from MessageData ─────────────────────────────

function buildSource(m: MessageData, reason: string): ChatSource {
  const meta = m.metadata;
  return {
    messageId: m.id,
    sender: m.sender,
    chatName: m.chat_name || 'Unknown',
    content: m.content,
    timestamp: m.timestamp,
    matchReason: reason,
    mediaType: meta?.mediaType || null,
    messageKey: meta?.messageKey || null,
    hasMedia: !!meta?.mediaType,
    documentName: meta?.document?.fileName || null,
    imageDescription: meta?.imageAnalysis?.description || null,
    documentSummary: (meta?.documentAnalysis?.summary && !isCorruptedContent(meta.documentAnalysis.summary))
      ? meta.documentAnalysis.summary : null,
  };
}
