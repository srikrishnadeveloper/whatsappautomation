/**
 * Hybrid Action Items Store
 * Uses Supabase when credentials are available, falls back to in-memory storage
 */

import { hasSupabaseCredentials } from '../config/supabase';
import { PendingWriteQueue, PendingWrite } from './pending-writes';

import { isDemoMode } from '../utils/demo-mode';
import { parseDeadline as parseNaturalDeadline } from '../classifier/deadline-parser';
import { localTodayString, localDateString } from './local-date';
const actionItemWriteQueue = new PendingWriteQueue('pending-actionitem-writes.json', 'action-item');

export interface ActionItem {
  id: string;
  messageId: string | null;
  title: string;
  description: string | null;
  sender: string | null;
  chatName: string | null;
  priority: 'urgent' | 'high' | 'medium' | 'low';
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  category: 'work' | 'study' | 'personal' | 'urgent' | 'other';
  dueDate: string | null;
  dueTime: string | null;
  recurrence?: 'daily' | 'weekly' | null;
  spawnedFromId?: string | null;
  tags: string[];
  originalMessage: string | null;
  aiConfidence: number | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  userId?: string;
  source?: 'whatsapp' | 'gmail';
}

export interface ActionItemStats {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  cancelled: number;
  byPriority: Record<string, number>;
  byCategory: Record<string, number>;
  todayDue: number;
  overdue: number;
}

// In-memory fallback store
class InMemoryActionItemsStore {
  private items: Map<string, ActionItem> = new Map();
  private idCounter: number = 1;

  async add(item: Omit<ActionItem, 'id' | 'createdAt' | 'updatedAt'> & { createdAt?: string; updatedAt?: string }, userId?: string): Promise<ActionItem> {
    const id = `action-${Date.now()}-${this.idCounter++}`;
    const now = new Date().toISOString();
    const actionItem: ActionItem = {
      ...item,
      userId: userId || item.userId,
      id,
      createdAt: item.createdAt || now,
      updatedAt: item.updatedAt || item.createdAt || now
    };
    this.items.set(id, actionItem);
    return actionItem;
  }

  async get(id: string, userId?: string): Promise<ActionItem | undefined> {
    const item = this.items.get(id);
    if (!item || (userId && item.userId !== userId)) return undefined;
    return item;
  }

  async getAll(filters?: {
    status?: string;
    priority?: string;
    category?: string;
    search?: string;
    tag?: string;
    dueBefore?: string;
    dueAfter?: string;
    limit?: number;
    offset?: number;
    userId?: string;
  }): Promise<{ data: ActionItem[]; total: number }> {
    let items = Array.from(this.items.values());

    if (filters?.userId) {
      items = items.filter(i => i.userId === filters.userId);
    }

    if (filters?.status) {
      items = items.filter(i => i.status === filters.status);
    }
    if (filters?.priority) {
      items = items.filter(i => i.priority === filters.priority);
    }
    if (filters?.category) {
      items = items.filter(i => i.category === filters.category);
    }
    if (filters?.tag) {
      const tag = filters.tag.toLowerCase();
      items = items.filter(i => Array.isArray(i.tags) && i.tags.some(t => typeof t === 'string' && t.toLowerCase() === tag));
    }
    if (filters?.dueBefore) {
      items = items.filter(i => i.dueDate && i.dueDate <= (filters.dueBefore as string));
    }
    if (filters?.dueAfter) {
      items = items.filter(i => i.dueDate && i.dueDate >= (filters.dueAfter as string));
    }
    if (filters?.search) {
      const search = filters.search.toLowerCase();
      items = items.filter(i => 
        i.title.toLowerCase().includes(search) ||
        (i.description?.toLowerCase().includes(search))
      );
    }

    items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    const total = items.length;
    const offset = filters?.offset || 0;
    const limit = filters?.limit || 50;
    items = items.slice(offset, offset + limit);

    return { data: items, total };
  }

  async update(id: string, updates: Partial<ActionItem>, userId?: string): Promise<ActionItem | null> {
    const item = this.items.get(id);
    if (!item || (userId && item.userId !== userId)) return null;
    const { id: _id, userId: _userId, createdAt: _createdAt, ...safeUpdates } = updates as any;
    // The recurrence despawn logic treats createdAt !== updatedAt as proof the
    // user touched the spawn. A same-millisecond create+edit would erase that
    // proof and let despawn retract user data — guarantee strict ordering so
    // the touched-signal is sound rather than clock-luck. (Supabase can't hit
    // this: its network round trips are inherently multi-millisecond.)
    let stamp = new Date().toISOString();
    if (stamp <= item.createdAt) {
      stamp = new Date(new Date(item.createdAt).getTime() + 1).toISOString();
    }
    const updated = { 
      ...item, 
      ...safeUpdates,
      updatedAt: stamp 
    };
    this.items.set(id, updated);
    return updated;
  }

  async delete(id: string, userId?: string): Promise<boolean> {
    const item = this.items.get(id);
    if (!item || (userId && item.userId !== userId)) return false;
    return this.items.delete(id);
  }

  async complete(id: string, userId?: string): Promise<ActionItem | null> {
    const item = this.items.get(id);
    if (!item || (userId && item.userId !== userId)) return null;
    const now = new Date().toISOString();
    const updated = { 
      ...item, 
      status: 'completed' as const,
      completedAt: now,
      updatedAt: now
    };
    this.items.set(id, updated);
    return updated;
  }

  async getStats(userId?: string): Promise<ActionItemStats> {
    let items = Array.from(this.items.values());
    if (userId) items = items.filter(i => i.userId === userId);
    // Owner-local calendar comparison on date strings — exact and immune to
    // every timezone trap. The old server-local midnight Date comparison
    // misclassified overdue/today for hours around midnight IST (and mixed
    // UTC-parsed date-only strings with server-local midnights).
    const todayStr = localTodayString();

    const stats: ActionItemStats = {
      total: items.length,
      pending: items.filter(i => i.status === 'pending').length,
      inProgress: items.filter(i => i.status === 'in_progress').length,
      completed: items.filter(i => i.status === 'completed').length,
      cancelled: items.filter(i => i.status === 'cancelled').length,
      byPriority: {},
      byCategory: {},
      todayDue: 0,
      overdue: 0
    };

    items.forEach(item => {
      stats.byPriority[item.priority] = (stats.byPriority[item.priority] || 0) + 1;
      stats.byCategory[item.category] = (stats.byCategory[item.category] || 0) + 1;
      
      if (item.dueDate && item.status !== 'completed') {
        // dueDate values are date-only strings in this system; slice defends
        // against any legacy full-ISO rows. String comparison is exact for
        // zero-padded ISO dates.
        const dueStr = String(item.dueDate).slice(0, 10);
        if (dueStr < todayStr) {
          stats.overdue++;
        } else if (dueStr === todayStr) {
          stats.todayDue++;
        }
      }
    });

    return stats;
  }

  async clear(userId?: string): Promise<number> {
    if (!userId) {
      const count = this.items.size;
      this.items.clear();
      return count;
    }
    let count = 0;
    for (const [id, item] of this.items.entries()) {
      if (item.userId === userId) {
        this.items.delete(id);
        count++;
      }
    }
    return count;
  }
}

// Hybrid store — tries Supabase first, falls back to in-memory
class HybridActionItemsStore {
  private inMemoryStore = new InMemoryActionItemsStore();
  private supabaseStore: any = null;
  private useSupabase: boolean = false;
  private initialized: boolean = false;

  private async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    if (isDemoMode()) {
      console.log('📦 Hybrid Store: Using isolated in-memory action items for demo mode');
      this.useSupabase = false;
      return;
    }

    if (hasSupabaseCredentials()) {
      try {
        const { supabaseActionItems } = await import('./supabase-action-items');
        this.supabaseStore = supabaseActionItems;
        this.useSupabase = true;
        console.log('✅ Hybrid Store: Using Supabase for action items');
      } catch (error) {
        console.log('⚠️ Hybrid Store: Supabase action items failed, using in-memory');
        this.useSupabase = false;
      }
    } else {
      console.log('📦 Hybrid Store: Using in-memory storage for action items');
      this.useSupabase = false;
    }
  }

  async add(item: Omit<ActionItem, 'id' | 'createdAt' | 'updatedAt'> & { createdAt?: string; updatedAt?: string }, userId?: string, jwt?: string): Promise<ActionItem> {
    await this.initialize();
    
    if (this.useSupabase && this.supabaseStore) {
      try {
        const result = await this.supabaseStore.create({
          ...item,
          title: item.title || 'Untitled',
        }, userId, jwt);
        console.log(`💾 Action item SAVED to Supabase (ID: ${result.id})`);
        return result;
      } catch (error: any) {
        console.error('❌ Supabase action item save failed — queued for background retry:', error.message);
        if (userId) {
          actionItemWriteQueue.enqueue({ ...item, title: item.title || 'Untitled' }, userId, jwt);
          this.startRetryLoop();
        }
      }
    }
    
    const result = await this.inMemoryStore.add(item, userId);
    console.log(`📦 Action item saved to IN-MEMORY (ID: ${result.id}) - Will be lost on restart!`);
    return result;
  }

  async createFromMessage(
    messageId: string | null,
    content: string,
    sender: string,
    chatName: string | null,
    classification: {
      category: string;
      priority: string;
      decision: string;
      suggestedTask?: string;
      deadline?: string;
    },
    userId?: string,
    jwt?: string
  ): Promise<ActionItem | null> {
    await this.initialize();

    if (classification.decision === 'ignore') return null;
    const fallbackItem = {
      messageId,
      title: classification.suggestedTask || content.substring(0, 80),
      description: content.length > 100 ? content : null,
      sender,
      chatName,
      priority: (classification.priority as any) || 'medium',
      status: 'pending' as const,
      category: (classification.category as any) || 'other',
      dueDate: (() => {
        // The fallback path used to hardcode null — a queued/in-memory item
        // silently lost the deadline even when the classifier found one.
        if (!classification.deadline) return null;
        const parsed = parseNaturalDeadline(classification.deadline);
        if (!parsed.found || !parsed.date) return null;
        return localDateString(parsed.date);
      })(),
      dueTime: null,
      tags: [],
      originalMessage: content,
      aiConfidence: 0.5,
      completedAt: null,
    };

    if (this.useSupabase && this.supabaseStore) {
      try {
        return await this.supabaseStore.createFromMessage(messageId, content, sender, chatName, classification, userId, jwt);
      } catch (error: any) {
        console.error('❌ Supabase createFromMessage failed — queued for background retry:', error.message);
        if (userId) {
          actionItemWriteQueue.enqueue({ ...fallbackItem, title: fallbackItem.title || 'Untitled' }, userId, jwt);
          this.startRetryLoop();
        }
      }
    }

    return this.inMemoryStore.add(fallbackItem, userId);
  }

  private startRetryLoop() {
    actionItemWriteQueue.startRetryLoop(async (write: PendingWrite) => {
      if (!this.supabaseStore) throw new Error('Supabase unavailable');
      try {
        await this.supabaseStore.create(write.payload, write.userId, write.jwt);
      } catch (err) {
        // JWT-expiry fallback — see hybrid-message-store.
        if (!write.jwt) throw err;
        await this.supabaseStore.create(write.payload, write.userId, undefined);
      }
      return true;
    });
  }

  async get(id: string, userId?: string, jwt?: string): Promise<ActionItem | undefined> {
    await this.initialize();
    
    if (this.useSupabase && this.supabaseStore) {
      try {
        return await this.supabaseStore.get(id, userId, jwt);
      } catch (error: any) {
        console.error('Supabase get failed:', error.message);
      }
    }
    
    return this.inMemoryStore.get(id, userId);
  }

  async getAll(filters?: {
    status?: string;
    priority?: string;
    category?: string;
    search?: string;
    tag?: string;
    dueBefore?: string;
    dueAfter?: string;
    limit?: number;
    offset?: number;
    userId?: string;
    jwt?: string;
  }): Promise<{ data: ActionItem[]; total: number }> {
    await this.initialize();
    
    if (this.useSupabase && this.supabaseStore) {
      try {
        return await this.supabaseStore.getAll(filters);
      } catch (error: any) {
        console.error('Supabase getAll failed (falling back to in-memory):', error.message);
      }
    }
    
    return this.inMemoryStore.getAll(filters);
  }

  async update(id: string, updates: Partial<ActionItem>, userId?: string, jwt?: string): Promise<ActionItem | null> {
    await this.initialize();

    // Completion semantics must survive the generic PATCH path: the UI completes
    // tasks through update(), and a shallow merge never stamped completedAt —
    // silently zeroing every digest "completed today" counter (surfaced by the
    // browser-driven cross-surface verification lane). Stamp on completion,
    // clear on reopening; deterministic on transition direction alone.
    if (updates.status === 'completed' && updates.completedAt === undefined) {
      updates = { ...updates, completedAt: new Date().toISOString() };
    } else if (updates.status !== undefined && updates.status !== 'completed' && updates.completedAt === undefined) {
      updates = { ...updates, completedAt: null };
    }

    if (this.useSupabase && this.supabaseStore) {
      try {
        return await this.supabaseStore.update(id, updates, userId, jwt);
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

  async complete(id: string, userId?: string, jwt?: string): Promise<ActionItem | null> {
    await this.initialize();
    
    if (this.useSupabase && this.supabaseStore) {
      try {
        return await this.supabaseStore.complete(id, userId, jwt);
      } catch (error: any) {
        console.error('Supabase complete failed:', error.message);
      }
    }
    
    return this.inMemoryStore.complete(id, userId);
  }

  async getStats(userId?: string, jwt?: string): Promise<ActionItemStats> {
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

  async clearAll(userId?: string, jwt?: string): Promise<number> {
    await this.initialize();
    
    if (this.useSupabase && this.supabaseStore && userId) {
      try {
        const statsBefore = await this.supabaseStore.getStats(userId, jwt);
        await this.supabaseStore.clear(userId, jwt);
        console.log(`🗑️ Cleared ${statsBefore.total} action items from Supabase`);
        return statsBefore.total;
      } catch (error: any) {
        console.error('Supabase clearAll failed:', error.message);
      }
    }
    
    // In-memory clear
    const items = await this.inMemoryStore.getAll({ limit: 10000, userId });
    const count = items.total;
    await this.inMemoryStore.clear(userId);
    console.log(`🗑️ Cleared ${count} action items from in-memory`);
    return count;
  }

  getStorageType(): string {
    return this.useSupabase ? 'supabase' : 'in-memory';
  }
}

// Export singleton
export const hybridActionItems = new HybridActionItemsStore();
