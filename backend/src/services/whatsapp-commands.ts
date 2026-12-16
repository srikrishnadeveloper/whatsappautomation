// WhatsApp-native task commands — the loop-closer: tasks flow IN from
// WhatsApp passively, and now they can be managed from WhatsApp too, without
// opening the web app.
//
// STRICT scope: commands are only honored in the owner's own self-chat
// ("Message yourself" — remoteJid is the account's own jid AND fromMe is
// true). Never in groups, never in other people's chats, never on inbound
// messages from others. Replies go only to that same self-chat. This keeps
// the entire feature inside data the owner already owns.
//
// Commands (case-insensitive):
//   done <text>   — complete the pending task whose title best matches <text>
//   tasks / list  — reply with up to 10 pending tasks, due/overdue first
//   help          — list commands
//
// A recognized command message is consumed (not stored as task fodder) so
// "done groceries" doesn't itself become a new extracted task.

import { hybridActionItems } from './hybrid-action-items';
import { spawnNextRecurrence } from './recurrence-spawn';
import { broadcastActionEvent } from './action-events';

export interface CommandParse {
  kind: 'done' | 'list' | 'help' | 'add' | 'snooze' | null;
  query: string;
  dueDate?: string | null;
}

// Owner-local calendar date N days from now, as YYYY-MM-DD. The owner is in a
// non-UTC timezone: before 05:30 IST the UTC date is still yesterday, so naive
// UTC arithmetic makes "today" tasks instantly overdue and "tomorrow" land a
// day early. Shares the digest scheduler's configurable offset (default IST).
function ownerLocalDate(daysFromNow = 0): string {
  const offsetMin = parseInt(process.env.DIGEST_UTC_OFFSET_MINUTES || '330', 10);
  return new Date(Date.now() + (offsetMin + daysFromNow * 24 * 60) * 60 * 1000).toISOString().slice(0, 10);
}

export function parseCommand(content: string): CommandParse {
  const text = (content || '').trim();
  if (!text || text.length > 500) return { kind: null, query: '' };
  const lower = text.toLowerCase();
  if (lower === 'tasks' || lower === 'list' || lower === 'task list' || lower === 'todo' || lower === 'to-do') {
    return { kind: 'list', query: '' };
  }
  if (lower === 'help' || lower === 'commands' || lower === '?') {
    return { kind: 'help', query: '' };
  }
  const doneMatch = lower.match(/^done\s+(.+)$/);
  if (doneMatch) {
    return { kind: 'done', query: text.slice(text.toLowerCase().indexOf(doneMatch[1])).trim() };
  }
  // Snooze: push a task's due date forward without opening the app.
  // "snooze report" → tomorrow; "snooze report next week" → +7 days.
  const snoozeMatch = lower.match(/^snooze\s+(.+)$/);
  if (snoozeMatch) {
    let body = text.slice(text.toLowerCase().indexOf(snoozeMatch[1])).trim();
    let days = 1;
    const weekSuffix = body.match(/\s+next week$/i);
    if (weekSuffix) {
      body = body.slice(0, body.length - weekSuffix[0].length).trim();
      days = 7;
    } else {
      const tomorrowSuffix = body.match(/\s+tomorrow$/i);
      if (tomorrowSuffix) body = body.slice(0, body.length - tomorrowSuffix[0].length).trim();
    }
    if (body) {
      return { kind: 'snooze', query: body, dueDate: ownerLocalDate(days) };
    }
  }
  // Quick capture: "task <text>", "add <text>", "remind me to <text>" — with
  // an optional trailing today/tomorrow for the due date. Anything more
  // complex belongs in the web UI or natural extraction.
  const addMatch = lower.match(/^(?:task|add|remind me(?: to)?)\s+(.+)$/);
  if (addMatch) {
    let body = text.slice(text.toLowerCase().indexOf(addMatch[1])).trim();
    let dueDate: string | null = null;
    const suffix = body.match(/\s+(today|tomorrow)$/i);
    if (suffix) {
      body = body.slice(0, body.length - suffix[0].length).trim();
      dueDate = ownerLocalDate(suffix[1].toLowerCase() === 'tomorrow' ? 1 : 0);
    }
    if (body) return { kind: 'add', query: body, dueDate };
  }
  return { kind: null, query: '' };
}

// Case-insensitive substring match first (most predictable), then word overlap
// as a looser fallback. Returns null when nothing matches well enough — a
// wrong completion is much worse than a "not found" reply.
export function matchTask(items: any[], query: string): any | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const substring = items.filter((item) => item.title?.toLowerCase().includes(q));
  if (substring.length === 1) return substring[0];
  if (substring.length > 1) {
    // Exact-title match wins among substring hits
    const exact = substring.find((item) => item.title.toLowerCase() === q);
    return exact || null; // ambiguous — ask the user to be more specific
  }
  const qWords = new Set(q.split(/\s+/).filter((w) => w.length > 2));
  if (!qWords.size) return null;
  let best: any = null;
  let bestScore = 0;
  for (const item of items) {
    const title = (item.title || '').toLowerCase();
    const words = title.split(/\s+/).filter((w: string) => w.length > 2);
    const overlap = words.filter((w: string) => qWords.has(w)).length;
    const score = words.length ? overlap / words.length : 0;
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return bestScore >= 0.6 ? best : null;
}

function formatDue(item: any): string {
  if (!item.dueDate) return '';
  const today = ownerLocalDate(0);
  if (item.dueDate === today) return ' (due today)';
  if (item.dueDate < today) return ` (overdue: ${item.dueDate})`;
  return ` (due ${item.dueDate})`;
}

const PRIORITY_MARKS: Record<string, string> = { urgent: '‼️', high: '❗' };

export function formatTaskList(items: any[]): string {
  if (!items.length) return '✅ No pending tasks — all clear!';
  const lines = items.slice(0, 10).map((item, i) => {
    const recur = item.recurrence ? ` 🔁${item.recurrence}` : '';
    const mark = PRIORITY_MARKS[item.priority] ? `${PRIORITY_MARKS[item.priority]} ` : '';
    return `${i + 1}. ${mark}${item.title}${formatDue(item)}${recur}`;
  });
  const extra = items.length > 10 ? `\n…and ${items.length - 10} more` : '';
  return `📋 Pending tasks:\n${lines.join('\n')}${extra}\n\nReply "done <task name>" to complete one.`;
}

export function helpText(): string {
  return [
    '🤖 MindLine commands (this chat only):',
    '• "tasks" — list your pending tasks',
    '• "done <task name>" — complete a task',
    '• "snooze <task name> [tomorrow|next week]" — push the due date forward',
    '• "task <something> [today|tomorrow]" — quick-capture a new task',
    '• "help" — show this message',
  ].join('\n');
}

export interface CommandResult {
  reply: string;
  handled: boolean;
}

// Execute a parsed command against the owner's tasks. Errors inside never
// propagate — a broken command must not break message ingestion.
export async function executeCommand(parse: CommandParse, userId: string): Promise<CommandResult> {
  try {
    if (parse.kind === 'help') {
      return { reply: helpText(), handled: true };
    }
    if (parse.kind === 'list') {
      const result = await hybridActionItems.getAll({ status: 'pending', userId, limit: 100 });
      const items = (result?.data || []).sort((a: any, b: any) => {
        // due/overdue first, then undated
        if (!a.dueDate && !b.dueDate) return 0;
        if (!a.dueDate) return 1;
        if (!b.dueDate) return -1;
        return a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0;
      });
      return { reply: formatTaskList(items), handled: true };
    }
    if (parse.kind === 'done') {
      const result = await hybridActionItems.getAll({ status: 'pending', userId, limit: 200 });
      const items = result?.data || [];
      const match = matchTask(items, parse.query);
      if (!match) {
        const anySubstring = items.some((item: any) => item.title?.toLowerCase().includes(parse.query.toLowerCase()));
        return {
          reply: anySubstring
            ? `🤔 Several tasks match "${parse.query}" — be more specific?`
            : `❓ No pending task matches "${parse.query}". Reply "tasks" to see the list.`,
          handled: true,
        };
      }
      const completed = await hybridActionItems.complete(match.id, userId);
      if (!completed) {
        return { reply: `⚠️ Couldn't complete "${match.title}" — try the web app.`, handled: true };
      }
      broadcastActionEvent(userId, 'updated', completed);
      const spawned = await spawnNextRecurrence(completed, userId);
      if (spawned) broadcastActionEvent(userId, 'created', spawned);
      const recurNote = spawned ? `\n🔁 Next instance created for ${spawned.dueDate}` : '';
      return { reply: `✅ Done: ${match.title}${recurNote}`, handled: true };
    }
    if (parse.kind === 'snooze') {
      const result = await hybridActionItems.getAll({ status: 'pending', userId, limit: 200 });
      const items = result?.data || [];
      const match = matchTask(items, parse.query);
      if (!match) {
        return { reply: `❓ No pending task matches "${parse.query}" — nothing snoozed.`, handled: true };
      }
      const updated = await hybridActionItems.update(match.id, { dueDate: parse.dueDate }, userId);
      if (!updated) {
        return { reply: `⚠️ Couldn't snooze "${match.title}" — try the web app.`, handled: true };
      }
      broadcastActionEvent(userId, 'updated', updated);
      return { reply: `😴 Snoozed: ${match.title} → ${parse.dueDate}`, handled: true };
    }
    if (parse.kind === 'add') {
      const item = await hybridActionItems.add({
        messageId: null,
        title: parse.query,
        description: null,
        priority: 'medium',
        category: 'other',
        dueDate: parse.dueDate || null,
        dueTime: null,
        recurrence: null,
        tags: [],
        sender: 'Manual',
        chatName: null,
        originalMessage: parse.query,
        aiConfidence: null,
        status: 'pending',
        completedAt: null,
      } as any, userId);
      broadcastActionEvent(userId, 'created', item);
      const dueNote = parse.dueDate ? (parse.dueDate === new Date().toISOString().slice(0, 10) ? ' — due today' : ` — due ${parse.dueDate}`) : '';
      return { reply: `📌 Captured: ${parse.query}${dueNote}`, handled: true };
    }
    return { reply: '', handled: false };
  } catch (error: any) {
    console.error('WhatsApp command execution failed:', error.message);
    return { reply: '⚠️ Something went wrong running that command.', handled: true };
  }
}

// Self-chat detection: the jid of the owner's "message yourself" chat is their
// own phone number (or linked-device lid) — compare the numeric identity part.
export function isSelfChat(remoteJid: string | null | undefined, ownUserId: string | null | undefined): boolean {
  if (!remoteJid || !ownUserId) return false;
  const ownNumber = ownUserId.split(':')[0].split('@')[0];
  const jidNumber = remoteJid.split(':')[0].split('@')[0];
  return !!ownNumber && ownNumber === jidNumber && !remoteJid.endsWith('@g.us');
}
