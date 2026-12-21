/**
 * Daily summary generation shared by the API and wiki export.
 * Raw message bodies are available only in the API-facing summary type; wiki
 * export code intentionally omits them.
 */

import { hybridMessageStore } from './hybrid-message-store';
import { localDateString, localDayRangeUtc, localTodayString } from './local-date';
import { hybridActionItems } from './hybrid-action-items';

export interface DailySummaryData {
  date: string;
  narrative: string;
  highlights: string[];
  stats: {
    totalMessages: number;
    totalSenders: number;
    urgentMessages: number;
    tasksCreated: number;
    tasksCompleted: number;
    categories: Record<string, number>;
    topSenders: Array<{ sender: string; count: number }>;
  };
  tasks: {
    created: Array<{ id: string; title: string; priority?: string; status?: string }>;
    completed: Array<{ id: string; title: string; priority?: string; completedAt?: string }>;
  };
  recentMessages: Array<{
    id: string;
    sender?: string;
    content?: string;
    classification?: string;
    priority?: string;
    timestamp?: string;
  }>;
}

export function generateNarrativeSummary(data: {
  messageCount: number;
  senders: string[];
  categories: Record<string, number>;
  completedTasks: number;
  createdTasks: number;
  urgentMessages: number;
  date: string;
}): string {
  const { messageCount, senders, categories, completedTasks, createdTasks, urgentMessages, date } = data;

  if (messageCount === 0) {
    return 'It was a quiet day with no messages received.';
  }

  let narrative = '';
  // The date field is the UTC instant of the owner-local day's start. Label
  // by the owner-local calendar day it summarizes, not the server-local
  // rendering of that instant — otherwise the IST-midnight instant (18:30Z
  // the previous evening) never equals "today" and every label reads a day
  // early. UTC-noon of the owner-local day is safe for every timezone.
  const dayStr = localDateString(new Date(date).getTime());
  const [ly, lm, ld] = dayStr.split('-').map(Number);
  const noonUtc = new Date(Date.UTC(ly, lm - 1, ld, 12));
  const isToday = dayStr === localTodayString();
  const dayPrefix = isToday ? 'Today' : `On ${noonUtc.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' })}`;

  if (messageCount === 1) {
    narrative += `${dayPrefix}, you received 1 message from ${senders[0]}.`;
  } else if (messageCount < 5) {
    narrative += `${dayPrefix}, you received ${messageCount} messages from ${senders.length} ${senders.length === 1 ? 'person' : 'people'}.`;
  } else if (messageCount < 20) {
    narrative += `${dayPrefix}, you had a moderately active day with ${messageCount} messages across ${senders.length} conversations.`;
  } else {
    narrative += `${dayPrefix}, you had a busy day with ${messageCount} messages from ${senders.length} different contacts.`;
  }

  const topCategory = Object.entries(categories).sort((a, b) => b[1] - a[1])[0];
  if (topCategory && categories[topCategory[0]] > messageCount * 0.3) {
    const percentage = Math.round((categories[topCategory[0]] / messageCount) * 100);
    narrative += ` Most of your communication (${percentage}%) was ${topCategory[0]}-related.`;
  } else if (Object.keys(categories).length > 2) {
    narrative += ` Your messages were well-balanced across ${Object.keys(categories).join(', ')} categories.`;
  }

  if (urgentMessages > 0) {
    narrative += urgentMessages === 1
      ? ' You had 1 high-priority message that needed attention.'
      : ` You had ${urgentMessages} high-priority messages that needed attention.`;
  }

  if (completedTasks > 0 && createdTasks > 0) {
    narrative += ` You completed ${completedTasks} ${completedTasks === 1 ? 'task' : 'tasks'} and created ${createdTasks} new ${createdTasks === 1 ? 'one' : 'ones'}.`;
  } else if (completedTasks > 0) {
    narrative += ` You completed ${completedTasks} ${completedTasks === 1 ? 'task' : 'tasks'}.`;
  } else if (createdTasks > 0) {
    narrative += ` You created ${createdTasks} new ${createdTasks === 1 ? 'task' : 'tasks'} from your messages.`;
  }

  if (completedTasks > 0 || urgentMessages === 0) {
    narrative += ' Great work staying on top of things!';
  } else if (urgentMessages > 0) {
    narrative += ' Stay focused on those priorities!';
  }

  return narrative;
}

export async function buildDailySummary(userId?: string, jwt?: string, dateInput?: string | Date): Promise<DailySummaryData> {
  // Owner-local calendar-day bounds. Server-local midnight boundaries scan
  // the wrong day for the owner — before 05:30 IST the UTC date is still
  // yesterday, so the "daily" summary covered the wrong 24h entirely.
  const dayStr = typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dateInput)
    ? dateInput.slice(0, 10)
    : localDateString(dateInput ?? new Date());
  const { startMs, endMs } = localDayRangeUtc(dayStr);

  const startISO = new Date(startMs).toISOString();
  const endISO = new Date(endMs).toISOString();

  const { data: allMessages } = await hybridMessageStore.getAll({ limit: 1000, userId, jwt });
  const messages = allMessages.filter((m: any) => {
    const timestamp = m.timestamp || m.created_at;
    return timestamp >= startISO && timestamp < endISO;
  });

  const { data: allActions } = await hybridActionItems.getAll({ limit: 1000, userId, jwt });
  const createdTasks = allActions.filter((a: any) => {
    const created = a.created_at || a.createdAt;
    return created >= startISO && created < endISO;
  });
  const completedTasks = allActions.filter((a: any) => {
    const completed = a.completed_at || a.completedAt;
    return completed && completed >= startISO && completed < endISO;
  });

  const senders = [...new Set(messages.map((m: any) => m.sender || 'Unknown'))] as string[];
  const categories: Record<string, number> = {};
  let urgentCount = 0;

  messages.forEach((m: any) => {
    if (m.classification) {
      categories[m.classification] = (categories[m.classification] || 0) + 1;
    }
    if (m.priority === 'urgent' || m.priority === 'high') {
      urgentCount++;
    }
  });

  const narrative = generateNarrativeSummary({
    messageCount: messages.length,
    senders,
    categories,
    completedTasks: completedTasks.length,
    createdTasks: createdTasks.length,
    urgentMessages: urgentCount,
    date: startISO,
  });

  const highlights: string[] = [];
  if (messages.length > 0) {
    highlights.push(`${messages.length} messages from ${senders.length} ${senders.length === 1 ? 'contact' : 'contacts'}`);
  }
  if (urgentCount > 0) {
    highlights.push(`${urgentCount} high-priority ${urgentCount === 1 ? 'message' : 'messages'}`);
  }
  if (createdTasks.length > 0) {
    highlights.push(`${createdTasks.length} new ${createdTasks.length === 1 ? 'task created' : 'tasks created'}`);
  }
  if (completedTasks.length > 0) {
    highlights.push(`${completedTasks.length} ${completedTasks.length === 1 ? 'task completed' : 'tasks completed'}`);
  }
  const topCategory = Object.entries(categories).sort((a, b) => b[1] - a[1])[0];
  if (topCategory) {
    highlights.push(`Most messages were ${topCategory[0]}`);
  }

  const senderCounts: Record<string, number> = {};
  messages.forEach((m: any) => {
    const sender = m.sender || 'Unknown';
    senderCounts[sender] = (senderCounts[sender] || 0) + 1;
  });
  const topSenders = Object.entries(senderCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([sender, count]) => ({ sender, count }));

  return {
    date: new Date(startMs).toISOString(),
    narrative,
    highlights,
    stats: {
      totalMessages: messages.length,
      totalSenders: senders.length,
      urgentMessages: urgentCount,
      tasksCreated: createdTasks.length,
      tasksCompleted: completedTasks.length,
      categories,
      topSenders,
    },
    tasks: {
      created: createdTasks.map((t: any) => ({
        id: t.id,
        title: t.title,
        priority: t.priority,
        status: t.status,
      })),
      completed: completedTasks.map((t: any) => ({
        id: t.id,
        title: t.title,
        priority: t.priority,
        completedAt: t.completed_at || t.completedAt,
      })),
    },
    recentMessages: messages.slice(0, 5).map((m: any) => ({
      id: m.id,
      sender: m.sender,
      content: m.content,
      classification: m.classification,
      priority: m.priority,
      timestamp: m.created_at || m.timestamp,
    })),
  };
}
