/**
 * Supabase Action Items Service
 * Manages action items extracted from WhatsApp messages using Supabase (Postgres)
 * Every operation requires a userId for data isolation
 */

import { getSupabaseClient, createAuthenticatedClient } from '../config/supabase';
import { clampPagination } from '../utils/pagination';
import { localTodayString } from './local-date';
import log from './activity-log';
import { EventEmitter } from 'events';
import { encryptContent, decryptContent } from './encryption';
import { parseDeadline as parseNaturalDeadline, extractTime } from '../classifier/deadline-parser';

export interface ActionItem {
  id: string;
  messageId: string | null;
  title: string;
  description: string | null;
  sender: string;
  chatName: string | null;
  priority: 'urgent' | 'high' | 'medium' | 'low';
  status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
  category: 'work' | 'study' | 'personal' | 'urgent' | 'other';
  dueDate: string | null;
  dueTime: string | null;
  recurrence?: 'daily' | 'weekly' | null;
  spawnedFromId?: string | null;
  tags: string[];
  originalMessage: string;
  aiConfidence: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  userId?: string;
  source?: 'whatsapp' | 'gmail';
  gmailMessageId?: string | null;
}

export interface ActionItemStats {
  total: number;
  pending: number;
  inProgress: number;
  completed: number;
  cancelled: number;
  byPriority: {
    urgent: number;
    high: number;
    medium: number;
    low: number;
  };
  byCategory: {
    work: number;
    study: number;
    personal: number;
    urgent: number;
    other: number;
  };
  todayDue: number;
  overdue: number;
}

class SupabaseActionItemsService extends EventEmitter {
  private getDb(jwt?: string) {
    return jwt ? createAuthenticatedClient(jwt) : getSupabaseClient();
  }

  constructor() {
    super();
  }

  // Create action item from classified message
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
    if (classification.decision === 'ignore') return null;

    let dueDate: string | null = null;
    let dueTime: string | null = null;
    if (classification.deadline) {
      const parsed = this.parseDeadline(classification.deadline);
      dueDate = parsed.date;
      dueTime = parsed.time;
    }

    const tags = this.extractTags(content, classification.category);

    const row = {
      user_id: userId || null,
      message_id: messageId,
      title: classification.suggestedTask || this.generateTitle(content),
      description: content.length > 100 ? encryptContent(content) : null,
      sender,
      chat_name: chatName,
      priority: this.mapPriority(classification.priority),
      status: 'pending',
      category: this.mapCategory(classification.category),
      due_date: dueDate ? dueDate.split('T')[0] : null,
      due_time: dueTime,
      tags,
      original_message: encryptContent(content),
      ai_confidence: classification.decision === 'create' ? 0.9 : 0.6,
      completed_at: null,
    };

    const { data, error } = await this.getDb(jwt)
      .from('action_items')
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(`Action item insert failed: ${error.message}`);

    const actionItem = this.rowToActionItem(data);
    this.emit('created', actionItem);

    log.success('Action Item Created', actionItem.title, {
      id: data.id,
      priority: actionItem.priority,
      category: actionItem.category,
    });

    return actionItem;
  }

  // Create action item manually
  async create(itemData: Partial<ActionItem> & { title: string }, userId?: string, jwt?: string): Promise<ActionItem> {
    const row = {
      user_id: userId || null,
      message_id: itemData.messageId || null,
      title: itemData.title,
      description: itemData.description ? encryptContent(itemData.description) : null,
      sender: itemData.sender || 'Manual',
      chat_name: itemData.chatName || null,
      priority: itemData.priority || 'medium',
      status: itemData.status || 'pending',
      category: itemData.category || 'other',
      due_date: itemData.dueDate ? itemData.dueDate.split('T')[0] : null,
      due_time: itemData.dueTime || null,
      tags: itemData.tags || [],
      original_message: encryptContent(itemData.originalMessage || ''),
      ai_confidence: itemData.aiConfidence || 1.0,
      completed_at: null,
    };
    // Only write the column when set — if migration 005 hasn't been applied
    // yet, including it would error EVERY insert, not just recurring ones.
    if (itemData.recurrence) (row as any).recurrence = itemData.recurrence;
    if (itemData.spawnedFromId) (row as any).spawned_from_id = itemData.spawnedFromId;

    const { data, error } = await this.getDb(jwt)
      .from('action_items')
      .insert(row)
      .select()
      .single();

    if (error) throw new Error(`Action item create failed: ${error.message}`);

    const actionItem = this.rowToActionItem(data);
    this.emit('created', actionItem);
    return actionItem;
  }

  // Get single action item
  async get(id: string, userId?: string, jwt?: string): Promise<ActionItem | undefined> {
    let query = this.getDb(jwt).from('action_items').select('*').eq('id', id);
    if (userId) query = query.eq('user_id', userId);

    const { data, error } = await query.single();
    if (error || !data) return undefined;
    return this.rowToActionItem(data);
  }

  // Get all action items with filters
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
    const { limit, offset } = clampPagination(filters?.limit, filters?.offset);

    // Count query
    let countQuery = this.getDb(filters?.jwt).from('action_items').select('*', { count: 'exact', head: true });
    if (filters?.userId) countQuery = countQuery.eq('user_id', filters.userId);
    if (filters?.status) countQuery = countQuery.eq('status', filters.status);
    if (filters?.priority) countQuery = countQuery.eq('priority', filters.priority);
    if (filters?.category) countQuery = countQuery.eq('category', filters.category);
    if (filters?.dueBefore) countQuery = countQuery.lte('due_date', filters.dueBefore);
    if (filters?.dueAfter) countQuery = countQuery.gte('due_date', filters.dueAfter);
    // Encrypted original-message/description fields cannot be searched by
    // PostgREST. For search requests, scan a bounded recent window after
    // applying structured filters, decrypt in memory, and paginate the matches.
    if (filters?.search || filters?.tag) {
      const search = (filters?.search || '').toLowerCase();
      const tag = (filters?.tag || '').toLowerCase();
      let scanQuery = this.getDb(filters?.jwt)
        .from('action_items')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(500);

      if (filters?.userId) scanQuery = scanQuery.eq('user_id', filters.userId);
      if (filters?.status) scanQuery = scanQuery.eq('status', filters.status);
      if (filters?.priority) scanQuery = scanQuery.eq('priority', filters.priority);
      if (filters?.category) scanQuery = scanQuery.eq('category', filters.category);
      if (filters?.dueBefore) scanQuery = scanQuery.lte('due_date', filters.dueBefore);
      if (filters?.dueAfter) scanQuery = scanQuery.gte('due_date', filters.dueAfter);

      const { data: scanRows, error: scanError } = await scanQuery;
      if (scanError) throw new Error(`Action items search failed: ${scanError.message}`);

      const matches = (scanRows || [])
        .map(row => this.rowToActionItem(row))
        .filter(item => {
          if (tag && !(Array.isArray(item.tags) && item.tags.some(t => typeof t === 'string' && t.toLowerCase() === tag))) return false;
          if (!search) return true;
          return (
            item.title.toLowerCase().includes(search) ||
            item.sender.toLowerCase().includes(search) ||
            (item.description || '').toLowerCase().includes(search) ||
            item.originalMessage.toLowerCase().includes(search)
          );
        });

      return {
        data: matches.slice(offset, offset + limit),
        total: matches.length,
      };
    }

    const { count } = await countQuery;

    // Data query
    let query = this.getDb(filters?.jwt)
      .from('action_items')
      .select('*')
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (filters?.userId) query = query.eq('user_id', filters.userId);
    if (filters?.status) query = query.eq('status', filters.status);
    if (filters?.priority) query = query.eq('priority', filters.priority);
    if (filters?.category) query = query.eq('category', filters.category);
    if (filters?.dueBefore) query = query.lte('due_date', filters.dueBefore);
    if (filters?.dueAfter) query = query.gte('due_date', filters.dueAfter);

    const { data, error } = await query;
    if (error) throw new Error(`Action items query failed: ${error.message}`);

    return {
      data: (data || []).map(row => this.rowToActionItem(row)),
      total: count || 0,
    };
  }

  // Update action item
  async update(id: string, updates: Partial<ActionItem>, userId?: string, jwt?: string): Promise<ActionItem | null> {
    const updateData: any = { updated_at: new Date().toISOString() };
    if (updates.title !== undefined) updateData.title = updates.title;
    if (updates.description !== undefined) updateData.description = updates.description ? encryptContent(updates.description) : updates.description;
    if (updates.priority !== undefined) updateData.priority = updates.priority;
    if (updates.status !== undefined) updateData.status = updates.status;
    if (updates.category !== undefined) updateData.category = updates.category;
    if (updates.dueDate !== undefined) updateData.due_date = updates.dueDate ? updates.dueDate.split('T')[0] : null;
    if (updates.dueTime !== undefined) updateData.due_time = updates.dueTime;
    if (updates.tags !== undefined) updateData.tags = updates.tags;
    if (updates.recurrence !== undefined) updateData.recurrence = updates.recurrence || null;
    if (updates.completedAt !== undefined) updateData.completed_at = updates.completedAt;

    let query = this.getDb(jwt).from('action_items').update(updateData).eq('id', id);
    if (userId) query = query.eq('user_id', userId);

    const { data, error } = await query.select().single();
    if (error || !data) return null;

    const actionItem = this.rowToActionItem(data);
    this.emit('updated', actionItem);
    return actionItem;
  }

  // Mark complete
  async complete(id: string, userId?: string, jwt?: string): Promise<ActionItem | null> {
    return this.update(id, { status: 'completed', completedAt: new Date().toISOString() }, userId, jwt);
  }

  // Delete action item
  async delete(id: string, userId?: string, jwt?: string): Promise<boolean> {
    let query = this.getDb(jwt).from('action_items').delete().eq('id', id);
    if (userId) query = query.eq('user_id', userId);

    const { error } = await query;
    if (!error) this.emit('deleted', { id });
    return !error;
  }

  // Get statistics for a user
  async getStats(userId?: string, jwt?: string): Promise<ActionItemStats> {
    let query = this.getDb(jwt).from('action_items').select('status, priority, category, due_date');
    if (userId) query = query.eq('user_id', userId);

    const { data, error } = await query;
    if (error) throw new Error(`Stats query failed: ${error.message}`);

    const items = data || [];
    // "Today" is the owner's local calendar day, not UTC — on a UTC server
    // the naive split makes tasks due today look not-yet-due until 5:30am IST.
    const todayStr = localTodayString();

    const stats: ActionItemStats = {
      total: items.length,
      pending: 0,
      inProgress: 0,
      completed: 0,
      cancelled: 0,
      byPriority: { urgent: 0, high: 0, medium: 0, low: 0 },
      byCategory: { work: 0, study: 0, personal: 0, urgent: 0, other: 0 },
      todayDue: 0,
      overdue: 0,
    };

    items.forEach((item: any) => {
      switch (item.status) {
        case 'pending': stats.pending++; break;
        case 'in_progress': stats.inProgress++; break;
        case 'completed': stats.completed++; break;
        case 'cancelled': stats.cancelled++; break;
      }

      const p = item.priority as keyof typeof stats.byPriority;
      if (stats.byPriority[p] !== undefined) stats.byPriority[p]++;

      const c = item.category as keyof typeof stats.byCategory;
      if (stats.byCategory[c] !== undefined) stats.byCategory[c]++;

      if (item.due_date) {
        const dueStr = item.due_date.split('T')[0];
        if (dueStr === todayStr) stats.todayDue++;
        else if (dueStr < todayStr && item.status !== 'completed') stats.overdue++;
      }
    });

    return stats;
  }

  // Clear all action items for a specific user
  async clear(userId: string, jwt?: string): Promise<void> {
    const { error } = await this.getDb(jwt).from('action_items').delete().eq('user_id', userId);
    if (error) throw new Error(`Clear failed: ${error.message}`);
  }

  // Helper methods
  private parseDeadline(deadline: string): { date: string | null; time: string | null } {
    // Classifier deadline strings are natural language ('tomorrow', 'by friday',
    // 'oct 15') — new Date() parses almost none of them, so due dates were
    // silently dropped for nearly every task. The classifier's parser is
    // tested against this exact grammar.
    const parsed = parseNaturalDeadline(deadline);
    if (!parsed.found || !parsed.date) return { date: null, time: null };
    const d = parsed.date;
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    // Surface a time only when the message states one explicitly — the
    // parser's 23:59 end-of-day sentinel is a date boundary, not a real time.
    const t = extractTime(deadline);
    let time: string | null = null;
    if (t.found && t.time) {
      const m = t.time.match(/(\d{1,2}):?(\d{2})?\s*(am|pm)/i);
      if (m) {
        let hours = parseInt(m[1]);
        const minutes = m[2] ? parseInt(m[2]) : 0;
        const period = m[3].toLowerCase();
        if (period === 'pm' && hours < 12) hours += 12;
        if (period === 'am' && hours === 12) hours = 0;
        if (hours <= 23 && minutes <= 59) {
          time = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
        }
      }
    }
    return { date, time };
  }

  private extractTags(content: string, category: string): string[] {
    const tags: string[] = [];
    if (category) tags.push(category);
    const words = content.toLowerCase().split(/\s+/);
    const keywords = ['urgent', 'asap', 'important', 'deadline', 'meeting', 'call', 'email', 'review'];
    words.forEach(word => {
      if (keywords.includes(word) && !tags.includes(word)) tags.push(word);
    });
    return tags.slice(0, 5);
  }

  private generateTitle(content: string): string {
    const cleaned = content.replace(/\n/g, ' ').trim();
    if (cleaned.length <= 80) return cleaned;
    return cleaned.slice(0, 77) + '...';
  }

  private mapPriority(priority: string): 'urgent' | 'high' | 'medium' | 'low' {
    const map: Record<string, 'urgent' | 'high' | 'medium' | 'low'> = { urgent: 'urgent', high: 'high', medium: 'medium', low: 'low' };
    return map[priority?.toLowerCase()] || 'medium';
  }

  private mapCategory(category: string): 'work' | 'study' | 'personal' | 'urgent' | 'other' {
    const map: Record<string, 'work' | 'study' | 'personal' | 'urgent' | 'other'> = { work: 'work', study: 'study', personal: 'personal', urgent: 'urgent', other: 'other' };
    return map[category?.toLowerCase()] || 'other';
  }

  private rowToActionItem(row: any): ActionItem {
    return {
      id: row.id,
      messageId: row.message_id,
      title: row.title,
      description: row.description ? decryptContent(row.description) : row.description,
      sender: row.sender,
      chatName: row.chat_name,
      priority: row.priority,
      status: row.status,
      category: row.category,
      dueDate: row.due_date,
      dueTime: row.due_time,
      recurrence: row.recurrence || null,
      spawnedFromId: row.spawned_from_id || null,
      tags: row.tags || [],
      originalMessage: row.original_message ? decryptContent(row.original_message) : row.original_message,
      aiConfidence: row.ai_confidence != null ? Number(row.ai_confidence) : 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      completedAt: row.completed_at,
      userId: row.user_id,
      source: row.source || 'whatsapp',
      gmailMessageId: row.gmail_message_id || null,
    };
  }
}

export const supabaseActionItems = new SupabaseActionItemsService();
export default supabaseActionItems;
