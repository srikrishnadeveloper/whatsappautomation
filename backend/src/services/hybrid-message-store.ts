/**
 * Hybrid Message Store
 * Uses Supabase when credentials are available, falls back to in-memory storage
 */

import { StoredMessage } from './message-store';
import { hasSupabaseCredentials } from '../config/supabase';
import { encryptContent, decryptContent, isEncryptionEnabled, encryptBinaryContent, decryptBinaryContent } from './encryption';
import fs from 'fs';
import path from 'path';

// ---- Write-behind retry queue ---------------------------------------------
// When a Supabase write fails transiently (JWT refresh gap, network blip,
// Supabase downtime), the message must not silently degrade to volatile
// in-memory storage. Queue it encrypted on disk and retry in the background;
// on success the row lands in Supabase exactly once (existsByMessageKey
// dedupe protects against double-insert after ambiguous failures).
interface PendingWrite {
  message: any;
  userId: string;
  jwt?: string;
  enqueuedAt: number;
  attempts: number;
}

const PENDING_DIR = path.join(__dirname, '../../_IGNORE_session');
const PENDING_FILE = path.join(PENDING_DIR, 'pending-message-writes.json');
const MAX_RETRY_AGE_MS = 24 * 60 * 60 * 1000;
const pendingWrites: PendingWrite[] = [];
let retryTimerStarted = false;

function persistPendingWrites() {
  try {
    if (!fs.existsSync(PENDING_DIR)) fs.mkdirSync(PENDING_DIR, { recursive: true });
    fs.writeFileSync(PENDING_FILE, encryptBinaryContent(Buffer.from(JSON.stringify(pendingWrites), 'utf-8')));
  } catch (error: any) {
    console.error('Pending-write queue persist failed:', error.message);
  }
}

function loadPendingWrites() {
  try {
    if (!fs.existsSync(PENDING_FILE)) return;
    const decrypted = decryptBinaryContent(fs.readFileSync(PENDING_FILE));
    if (!decrypted) return;
    const parsed = JSON.parse(decrypted.toString('utf-8'));
    if (Array.isArray(parsed)) {
      for (const entry of parsed) {
        if (entry && entry.message && entry.userId) pendingWrites.push(entry);
      }
      if (pendingWrites.length) {
        console.log(`📥 Resumed ${pendingWrites.length} pending message write(s) from disk`);
      }
    }
  } catch (error: any) {
    console.error('Pending-write queue load failed:', error.message);
  }
}

function enqueuePendingWrite(message: any, userId: string, jwt?: string) {
  pendingWrites.push({ message, userId, jwt, enqueuedAt: Date.now(), attempts: 0 });
  persistPendingWrites();
}

// Use a distinctive wrapper key: user-influenced metadata may itself contain
// a generic "enc" field, which must not be mistaken for the encrypted envelope.
const ENC_META_KEY = '_enc_meta_v1';

function encryptMetadata(metadata: any): any {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || typeof metadata[ENC_META_KEY] === 'string') return metadata;
  const { messageKey, ...sensitiveMetadata } = metadata;
  return {
    [ENC_META_KEY]: encryptContent(JSON.stringify(sensitiveMetadata)),
    // Keep the deduplication key outside the encrypted payload so
    // existsByMessageKey can enforce idempotency without decrypting every row.
    ...(messageKey ? { messageKey } : {}),
  };
}

function decryptMetadata(metadata: any): any {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return metadata;
  const envelope = typeof metadata[ENC_META_KEY] === 'string' ? metadata[ENC_META_KEY]
    : typeof metadata.enc === 'string' && metadata.enc.startsWith('enc:') ? metadata.enc
    : null;
  if (!envelope) return metadata;
  try {
    const parsed = JSON.parse(decryptContent(envelope));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return metadata;
    return {
      ...parsed,
      ...(metadata.messageKey ? { messageKey: metadata.messageKey } : {}),
    };
  } catch {
    return metadata;
  }
}

function encryptMessageForStorage<T extends {
  content?: string | null;
  sender?: string | null;
  chat_name?: string | null;
  ai_reasoning?: string | null;
  metadata?: any;
}>(message: T): T {
  if (!isEncryptionEnabled()) return message;
  return {
    ...message,
    content: message.content ? encryptContent(message.content) : message.content,
    sender: message.sender ? encryptContent(message.sender) : message.sender,
    chat_name: message.chat_name ? encryptContent(message.chat_name) : message.chat_name,
    ai_reasoning: message.ai_reasoning ? encryptContent(message.ai_reasoning) : message.ai_reasoning,
    metadata: encryptMetadata(message.metadata),
  };
}

/** Decrypt sensitive fields on a message (no-op for legacy plaintext). */
function decryptMessage<T extends {
  content?: string | null;
  sender?: string | null;
  chat_name?: string | null;
  ai_reasoning?: string | null;
  metadata?: any;
}>(msg: T): T {
  return {
    ...msg,
    content: msg.content ? decryptContent(msg.content) : msg.content,
    sender: msg.sender ? decryptContent(msg.sender) : msg.sender,
    chat_name: msg.chat_name ? decryptContent(msg.chat_name) : msg.chat_name,
    ai_reasoning: msg.ai_reasoning ? decryptContent(msg.ai_reasoning) : msg.ai_reasoning,
    metadata: decryptMetadata(msg.metadata),
  };
}

function messageMatchesSearch(message: StoredMessage, search: string): boolean {
  const searchTerms = search.toLowerCase().split(/\s+/).filter(t => t.length >= 2);
  if (searchTerms.length === 0) return true;
  const blob = [
    message.content,
    message.sender,
    message.chat_name || '',
    message.metadata?.document?.fileName || '',
    message.metadata?.imageAnalysis?.description || '',
    message.metadata?.imageAnalysis?.extractedText || '',
    message.metadata?.documentAnalysis?.summary || '',
    message.metadata?.documentAnalysis?.extractedText || '',
    message.metadata?.documentAnalysis?.topics?.join(' ') || '',
    message.metadata?.documentAnalysis?.keyEntities?.join(' ') || '',
  ].join(' ').toLowerCase();
  return searchTerms.some(term => blob.includes(term));
}

// In-memory fallback store
class InMemoryMessageStore {
  private messages: Map<string, StoredMessage> = new Map();
  private idCounter: number = 1;

  add(message: Omit<StoredMessage, 'id' | 'created_at'>, userId?: string): StoredMessage {
    const id = `msg-${Date.now()}-${this.idCounter++}`;
    const storedMessage: StoredMessage = {
      ...message,
      user_id: userId || message.user_id,
      id,
      created_at: new Date().toISOString()
    };
    this.messages.set(id, storedMessage);
    
    // Keep only last 1000 messages
    if (this.messages.size > 1000) {
      const firstKey = this.messages.keys().next().value;
      if (firstKey) this.messages.delete(firstKey);
    }
    
    return storedMessage;
  }

  get(id: string, userId?: string): StoredMessage | undefined {
    const message = this.messages.get(id);
    if (!message || (userId && message.user_id !== userId)) return undefined;
    return message;
  }

  getAll(filters?: {
    classification?: string;
    decision?: string;
    priority?: string;
    search?: string;
    limit?: number;
    offset?: number;
    userId?: string;
  }): { data: StoredMessage[]; total: number } {
    let messages = Array.from(this.messages.values()).reverse();

    if (filters?.userId) {
      messages = messages.filter(m => m.user_id === filters.userId);
    }

    if (filters?.classification) {
      messages = messages.filter(m => m.classification === filters.classification);
    }
    if (filters?.decision) {
      messages = messages.filter(m => m.decision === filters.decision);
    }
    if (filters?.priority) {
      messages = messages.filter(m => m.priority === filters.priority);
    }
    if (filters?.search) {
      const searchTerms = filters.search.toLowerCase().split(/\s+/).filter(t => t.length >= 2);
      messages = messages.filter(m => {
        // Build a comprehensive search blob from all fields
        const blob = [
          m.content,
          m.sender,
          m.chat_name || '',
          m.metadata?.document?.fileName || '',
          m.metadata?.imageAnalysis?.description || '',
          m.metadata?.imageAnalysis?.extractedText || '',
          m.metadata?.documentAnalysis?.summary || '',
          m.metadata?.documentAnalysis?.extractedText || '',
          m.metadata?.documentAnalysis?.topics?.join(' ') || '',
          m.metadata?.documentAnalysis?.keyEntities?.join(' ') || '',
        ].join(' ').toLowerCase();
        // Match if ANY search term appears in the blob
        return searchTerms.some(term => blob.includes(term));
      });
    }

    const total = messages.length;
    const offset = filters?.offset || 0;
    const limit = filters?.limit || 50;
    messages = messages.slice(offset, offset + limit);

    return { data: messages, total };
  }

  update(id: string, updates: Partial<StoredMessage>, userId?: string): StoredMessage | null {
    const message = this.messages.get(id);
    if (!message || (userId && message.user_id !== userId)) return null;
    const { id: _id, user_id: _userId, created_at: _createdAt, ...safeUpdates } = updates as any;
    const updated = { ...message, ...safeUpdates };
    this.messages.set(id, updated);
    return updated;
  }

  delete(id: string, userId?: string): boolean {
    const message = this.messages.get(id);
    if (!message || (userId && message.user_id !== userId)) return false;
    return this.messages.delete(id);
  }

  getStats(userId?: string): any {
    let messages = Array.from(this.messages.values());
    if (userId) messages = messages.filter(m => m.user_id === userId);
    const stats = {
      total: messages.length,
      byClassification: {} as Record<string, number>,
      byDecision: {} as Record<string, number>,
      byPriority: {} as Record<string, number>,
      bySender: {} as Record<string, number>,
      recentMessages: messages.slice(-10).reverse()
    };

    messages.forEach(m => {
      if (m.classification) {
        stats.byClassification[m.classification] = (stats.byClassification[m.classification] || 0) + 1;
      }
      if (m.decision) {
        stats.byDecision[m.decision] = (stats.byDecision[m.decision] || 0) + 1;
      }
      if (m.priority) {
        stats.byPriority[m.priority] = (stats.byPriority[m.priority] || 0) + 1;
      }
      stats.bySender[m.sender] = (stats.bySender[m.sender] || 0) + 1;
    });

    return stats;
  }

  clear(userId?: string): number {
    if (!userId) {
      const count = this.messages.size;
      this.messages.clear();
      return count;
    }
    let count = 0;
    for (const [id, message] of this.messages.entries()) {
      if (message.user_id === userId) {
        this.messages.delete(id);
        count++;
      }
    }
    return count;
  }

  /** Drain rows that can be flushed with this user's JWT. */
  drainForUser(userId: string): StoredMessage[] {
    const selected: StoredMessage[] = [];
    for (const [id, message] of this.messages.entries()) {
      // Ownerless rows were captured before the first authenticated request;
      // the first data owner is the only safe identity that can claim them.
      if (!message.user_id || message.user_id === userId) {
        selected.push(message);
        this.messages.delete(id);
      }
    }
    return selected;
  }

  get size(): number {
    return this.messages.size;
  }
}

loadPendingWrites();

// Create the hybrid store — tries Supabase first, falls back to in-memory
class HybridMessageStore {
  private inMemoryStore = new InMemoryMessageStore();
  private supabaseStore: any = null;
  private useSupabase: boolean = false;
  private initialized: boolean = false;

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (hasSupabaseCredentials()) {
      try {
        const { supabaseMessageStore } = await import('./supabase-message-store');
        this.supabaseStore = supabaseMessageStore;
        this.useSupabase = true;
        console.log('✅ Hybrid Store: Using Supabase for messages');
      } catch (error) {
        console.log('⚠️ Hybrid Store: Supabase failed, using in-memory storage');
        this.useSupabase = false;
      }
    } else {
      console.log('📦 Hybrid Store: Using in-memory storage (no Supabase credentials)');
      this.useSupabase = false;
    }
  }

  async add(message: Omit<StoredMessage, 'id' | 'created_at'>, userId?: string, jwt?: string): Promise<StoredMessage> {
    await this.initialize();

    if (this.useSupabase && this.supabaseStore && userId) {
      // Encrypt content at rest (only when ENCRYPTION_SECRET is configured)
      const msgToStore = encryptMessageForStorage(message);
      try {
        const result = await this.supabaseStore.add(msgToStore, userId, jwt);
        console.log(`💾 Message SAVED to Supabase (ID: ${result.id}, User: ${userId}${isEncryptionEnabled() ? ', encrypted' : ''})`);
        // Return with decrypted content so callers see plaintext
        return decryptMessage(result);
      } catch (error: any) {
        console.error('❌ Supabase save failed — queued for background retry:', error.message);
        // Don't permanently disable Supabase – transient errors (JWT expiry, network) should not kill persistence.
        // Queue the encrypted form so the retry writes exactly what the first attempt would have.
        enqueuePendingWrite(msgToStore, userId, jwt);
        this.startRetryLoop();
      }
    }

    const result = this.inMemoryStore.add(message, userId);
    console.log(`📦 Message saved to IN-MEMORY (ID: ${result.id}) - Will be lost on restart!`);
    return result;
  }

  private startRetryLoop() {
    if (retryTimerStarted) return;
    retryTimerStarted = true;
    const timer = setInterval(() => { this.processPendingWrites().catch(() => {}); }, 60 * 1000);
    timer.unref?.();
    // Also try almost immediately — many failures are sub-minute blips.
    setTimeout(() => { this.processPendingWrites().catch(() => {}); }, 10 * 1000).unref?.();
  }

  private async processPendingWrites() {
    if (!pendingWrites.length || !this.supabaseStore) return;
    // Snapshot — the queue may grow while awaiting.
    const batch = pendingWrites.splice(0, pendingWrites.length);
    const remaining: PendingWrite[] = [];
    let flushed = false;

    for (const write of batch) {
      if (Date.now() - write.enqueuedAt > MAX_RETRY_AGE_MS) {
        console.error(`🗑️ Dropping pending write after 24h of failed retries (user: ${write.userId}) — message is lost from durable storage`);
        continue;
      }
      try {
        // Skip duplicates: an ambiguous earlier failure may have actually written the row.
        const key = write.message?.metadata?.messageKey;
        if (key) {
          const exists = await this.supabaseStore.existsByMessageKey(key, write.userId, write.jwt).catch(() => false);
          if (exists) {
            flushed = true;
            continue;
          }
        }
        await this.supabaseStore.add(write.message, write.userId, write.jwt);
        flushed = true;
        console.log(`✅ Pending message write flushed to Supabase (user: ${write.userId}, attempts: ${write.attempts + 1})`);
      } catch (error: any) {
        write.attempts += 1;
        remaining.push(write);
        if (write.attempts === 1 || write.attempts % 30 === 0) {
          console.error(`Pending write retry ${write.attempts} failed:`, error.message);
        }
      }
    }

    if (flushed || remaining.length !== batch.length) {
      pendingWrites.unshift(...remaining);
      persistPendingWrites();
    } else {
      pendingWrites.unshift(...remaining);
    }
  }

  async existsByMessageKey(messageKey: string, userId?: string, jwt?: string): Promise<boolean> {
    await this.initialize();

    if (this.useSupabase && this.supabaseStore) {
      try {
        return await this.supabaseStore.existsByMessageKey(messageKey, userId, jwt);
      } catch {
        return false;
      }
    }
    return false;
  }

  async get(id: string, userId?: string, jwt?: string): Promise<StoredMessage | undefined> {
    await this.initialize();

    if (this.useSupabase && this.supabaseStore) {
      try {
        const result = await this.supabaseStore.get(id, userId, jwt);
        return result ? decryptMessage(result) : result;
      } catch (error: any) {
        console.error('Supabase get failed:', error.message);
      }
    }

    return this.inMemoryStore.get(id, userId);
  }

  async getAll(filters?: {
    classification?: string;
    decision?: string;
    priority?: string;
    search?: string;
    limit?: number;
    offset?: number;
    userId?: string;
    jwt?: string;
  }): Promise<{ data: StoredMessage[]; total: number }> {
    await this.initialize();

    if (this.useSupabase && this.supabaseStore) {
      try {
        if (filters?.search && isEncryptionEnabled()) {
          // Encrypted content cannot be matched with PostgREST ILIKE. Scan a
          // bounded recent window server-side, decrypt locally, then apply the
          // same multi-field keyword semantics as the in-memory store.
          const scanWindow = await this.supabaseStore.getAll({
            ...filters,
            search: undefined,
            limit: 2000,
            offset: 0,
          });
          const decrypted = scanWindow.data.map(decryptMessage);
          const matched = decrypted.filter((message: StoredMessage) => messageMatchesSearch(message, filters.search!));
          const offset = filters.offset || 0;
          const limit = filters.limit || 50;
          return {
            data: matched.slice(offset, offset + limit),
            total: matched.length,
          };
        }

        const raw = await this.supabaseStore.getAll(filters);
        // Decrypt sensitive fields on every message returned (no-op if not encrypted)
        return { ...raw, data: raw.data.map(decryptMessage) };
      } catch (error: any) {
        console.error('Supabase getAll failed (falling back to in-memory):', error.message);
      }
    }

    return this.inMemoryStore.getAll(filters);
  }

  async update(id: string, updates: Partial<StoredMessage>, userId?: string, jwt?: string): Promise<StoredMessage | null> {
    await this.initialize();
    
    if (this.useSupabase && this.supabaseStore) {
      try {
        const encryptedUpdates = encryptMessageForStorage(updates);
        const updated = await this.supabaseStore.update(id, encryptedUpdates, userId, jwt);
        return updated ? decryptMessage(updated) : updated;
      } catch (error: any) {
        console.error('Supabase update failed:', error.message);
      }
    }
    
    return this.inMemoryStore.update(id, updates, userId);
  }

  async delete(id: string, userId?: string, jwt?: string): Promise<boolean> {
    await this.initialize();
    
    if (this.useSupabase && this.supabaseStore) {
      try {
        return await this.supabaseStore.delete(id, userId, jwt);
      } catch (error: any) {
        console.error('Supabase delete failed:', error.message);
      }
    }
    
    return this.inMemoryStore.delete(id, userId);
  }

  async getStats(userId?: string, jwt?: string): Promise<any> {
    await this.initialize();
    
    if (this.useSupabase && this.supabaseStore) {
      try {
        return await this.supabaseStore.getStats(userId, jwt);
      } catch (error: any) {
        console.error('Supabase getStats failed:', error.message);
      }
    }
    
    return this.inMemoryStore.getStats(userId);
  }

  async clear(userId?: string, jwt?: string): Promise<number> {
    await this.initialize();
    
    if (this.useSupabase && this.supabaseStore && userId) {
      try {
        await this.supabaseStore.clear(userId, jwt);
        return 0;
      } catch (error: any) {
        console.error('Supabase clear failed:', error.message);
      }
    }
    
    return this.inMemoryStore.clear(userId);
  }

  async clearAll(userId?: string, jwt?: string): Promise<number> {
    await this.initialize();
    
    if (this.useSupabase && this.supabaseStore && userId) {
      try {
        const countBefore = await this.supabaseStore.count(userId, jwt);
        await this.supabaseStore.clear(userId, jwt);
        console.log(`🗑️ Cleared ${countBefore} messages from Supabase`);
        return countBefore;
      } catch (error: any) {
        console.error('Supabase clearAll failed:', error.message);
      }
    }
    
    // In-memory clear
    const messages = this.inMemoryStore.getAll({ limit: 10000, userId });
    const count = messages.total;
    this.inMemoryStore.clear(userId);
    console.log(`🗑️ Cleared ${count} messages from in-memory`);
    return count;
  }

  getStorageType(): string {
    return this.useSupabase ? 'supabase' : 'in-memory';
  }

  /**
   * Flush any in-memory messages to Supabase.
   * Called when a JWT becomes available after server auto-start.
   */
  async flushInMemoryToSupabase(userId: string, jwt: string): Promise<number> {
    await this.initialize();
    if (!this.useSupabase || !this.supabaseStore) return 0;

    const pending = this.inMemoryStore.drainForUser(userId);
    if (pending.length === 0) return 0;

    console.log(`🔄 Flushing ${pending.length} in-memory messages to Supabase...`);
    let flushed = 0;
    for (const msg of pending) {
      try {
        const { id, created_at, ...data } = msg;
        const msgToStore = encryptMessageForStorage(data);
        await this.supabaseStore.add(msgToStore, userId, jwt);
        flushed++;
      } catch (err: any) {
        // Put unflushed messages back
        this.inMemoryStore.add(msg, msg.user_id || userId);
        console.error(`⚠️ Flush failed for message ${msg.id}: ${err.message}`);
      }
    }
    if (flushed > 0) {
      console.log(`✅ Flushed ${flushed}/${pending.length} messages to Supabase`);
    }
    return flushed;
  }
}

// Export singleton instance
export const hybridMessageStore = new HybridMessageStore();
