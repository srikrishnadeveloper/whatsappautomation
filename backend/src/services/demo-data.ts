/**
 * Deterministic local demo dataset.
 *
 * Loaded only when DEMO_BYPASS=1. Demo mode is a credential-free local review
 * harness; production deployments must omit that flag. The hybrid stores are
 * forced to isolated memory in demo mode, so these rows never enter Supabase.
 */

import { hybridMessageStore } from './hybrid-message-store';
import { hybridActionItems } from './hybrid-action-items';
import log from './activity-log';
import { localDateString, localDayRangeUtc, localTodayString } from './local-date';

import { isDemoMode } from '../utils/demo-mode';
const DAY_MS = 24 * 60 * 60 * 1000;

// Owner-frame arithmetic, same disease family as the deadline parser: the
// server runs UTC but the reviewer is in IST. Server-local setHours meant a
// "yesterday 7:30pm" demo message could land in the owner's TODAY near
// midnight, and UTC-date-sliced due dates made "due today" tasks read as
// overdue for the owner in early-morning IST hours — the reviewer's very
// first impression misclassifying urgency.
function daysAgo(days: number, hour = 10, minute = 0): string {
  const todayStr = localTodayString();
  const [y, m, d] = todayStr.split('-').map(Number);
  // Build the owner-local wall-clock moment, then shift it back into the
  // real UTC instant. localDayRangeUtc already encodes the owner offset —
  // derive the instant from the owner-local day's UTC start.
  const { startMs } = localDayRangeUtc(todayStr);
  return new Date(startMs - days * DAY_MS + hour * 3600000 + minute * 60000).toISOString();
}

function dateInDays(daysFromToday: number): string {
  const todayStr = localTodayString();
  const [y, m, d] = todayStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + daysFromToday)).toISOString().slice(0, 10);
}

export function getDemoGmailMessages() {
  return [
    {
      id: 'demo-gmail-1',
      gmail_id: 'demo-gmail-1',
      from_email: 'priya@productstudio.example',
      from_name: 'Priya Raman',
      subject: 'Release freeze moved to 7 PM',
      snippet: 'QA accepts one more candidate tonight — finish the payment-retry patch and post the signed build link before 6 PM.',
      body_text: 'Please finish the payment-retry patch and post the signed build link before 6 PM. QA will only accept one more candidate tonight.',
      labels: ['INBOX', 'IMPORTANT'],
      gmail_timestamp: daysAgo(0, 9, 20),
      is_read: false,
      has_attachments: false,
      classification: 'work',
      decision: 'create',
      priority: 'urgent',
    },
    {
      id: 'demo-gmail-2',
      gmail_id: 'demo-gmail-2',
      from_email: 'mentor@ssn.example',
      from_name: 'Dr. Meena Krishnan',
      subject: 'Scholarship statement feedback',
      snippet: 'Your draft is strong. Tighten the systems-project evidence and send the final version by Friday.',
      body_text: 'Your draft is strong. Tighten the systems-project evidence and send the final version by Friday.',
      labels: ['INBOX'],
      gmail_timestamp: daysAgo(1, 16, 45),
      is_read: true,
      has_attachments: true,
      classification: 'study',
      decision: 'create',
      priority: 'high',
    },
    {
      id: 'demo-gmail-3',
      gmail_id: 'demo-gmail-3',
      from_email: 'digest@devnews.example',
      from_name: 'DevNews Digest',
      subject: 'This week in developer tools',
      snippet: 'AI coding agents, TypeScript performance, and a new release radar.',
      body_text: 'AI coding agents, TypeScript performance, and a new release radar.',
      labels: ['INBOX', 'PROMOTIONS'],
      gmail_timestamp: daysAgo(2, 8, 5),
      is_read: true,
      has_attachments: false,
      classification: 'ignore',
      decision: 'ignore',
      priority: 'low',
    },
  ];
}


/**
 * Demo review data is intentionally relative to "today". A long-running demo
 * process otherwise becomes stale overnight and the digest opens empty even
 * though the inbox looks populated. Rebase the isolated in-memory dataset once
 * per calendar day; this is demo-only and never touches Supabase.
 */
export async function ensureDemoDataFresh(userId = 'demo-user'): Promise<boolean> {
  if (!isDemoMode()) return false;

  const existing = await hybridMessageStore.getAll({ limit: 100, userId });
  if (existing.total === 0) return seedDemoData(userId);

  const today = localTodayString();
  const hasCurrentDayEvidence = existing.data.some((message: any) => {
    const timestamp = message.timestamp || message.created_at;
    return timestamp && localDateString(new Date(timestamp).getTime()) === today;
  });
  if (hasCurrentDayEvidence) return false;

  await hybridActionItems.clearAll(userId);
  await hybridMessageStore.clearAll(userId);
  log.info('Demo productivity dataset rebased', 'Rolling the deterministic review evidence forward to today');
  return seedDemoData(userId);
}

export async function seedDemoData(userId = 'demo-user'): Promise<boolean> {
  if (!isDemoMode()) return false;

  const existing = await hybridMessageStore.getAll({ limit: 1, userId });
  if (existing.total > 0) return false;

  const messageSeeds = [
    {
      sender: 'Priya Raman',
      chat_name: 'Product Studio',
      timestamp: daysAgo(0, 9, 18),
      content: 'Release freeze moved to 7 PM\nPlease finish the payment-retry patch and post the signed build link before 6 PM.',
      message_type: 'text',
      classification: 'work',
      decision: 'create',
      priority: 'urgent',
      ai_reasoning: 'Contains a same-day release deadline, an owner, and a concrete deliverable.',
      metadata: { suggestedTask: 'Finish the payment-retry patch before 6 PM', messageKey: 'demo-wa-release' },
    },
    {
      sender: 'HR Team',
      chat_name: 'Internship Loop',
      timestamp: daysAgo(0, 8, 42),
      content: 'Interview confirmation\nYour final systems-design interview is tomorrow at 10:30 AM. Reply with your preferred joining location today.',
      message_type: 'text',
      classification: 'work',
      decision: 'create',
      priority: 'urgent',
      ai_reasoning: 'Interview scheduling requires a same-day response and has an explicit meeting time.',
      metadata: { suggestedTask: 'Confirm the interview joining location today', messageKey: 'demo-wa-interview' },
    },
    {
      sender: 'Arun Kumar',
      chat_name: 'ML Study Group',
      timestamp: daysAgo(0, 7, 55),
      content: 'Solar filament dataset is ready\nCan you review the validation split and augmentations before our evening call?',
      message_type: 'text',
      classification: 'study',
      decision: 'create',
      priority: 'high',
      ai_reasoning: 'Study-group collaboration with a review request tied to an evening call.',
      metadata: { suggestedTask: 'Review the solar filament validation split', messageKey: 'demo-wa-dataset' },
    },
    {
      sender: 'Sprint Bot',
      chat_name: 'Product Studio',
      timestamp: daysAgo(1, 18, 10),
      content: 'Sprint retro notes.pdf\nPlease review the action items before tomorrow\'s planning call.',
      message_type: 'document',
      classification: 'work',
      decision: 'review',
      priority: 'high',
      ai_reasoning: 'Document contains meeting follow-ups, but a human should verify the extracted owners.',
      metadata: {
        messageKey: 'demo-wa-retro-doc',
        mediaType: 'document',
        document: { fileName: 'Sprint retro notes.pdf', mimeType: 'application/pdf', fileSize: 674, pageCount: 1 },
      },
    },
    {
      sender: 'Amma',
      chat_name: null,
      timestamp: daysAgo(1, 19, 30),
      content: 'Call when you are free\nAlso remember to renew the hostel insurance before Sunday.',
      message_type: 'text',
      classification: 'personal',
      decision: 'create',
      priority: 'medium',
      ai_reasoning: 'Personal reminder with a clear renewal deadline.',
      metadata: { suggestedTask: 'Renew the hostel insurance before Sunday', messageKey: 'demo-wa-insurance' },
    },
    {
      sender: 'Dr. Meena Krishnan',
      chat_name: 'Scholarship Mentors',
      timestamp: daysAgo(2, 16, 40),
      content: 'Scholarship statement feedback\nTighten the systems-project evidence and send the final version by Friday.',
      message_type: 'text',
      classification: 'study',
      decision: 'create',
      priority: 'high',
      ai_reasoning: 'Mentor feedback includes an explicit Friday deliverable.',
      metadata: { suggestedTask: 'Send the final scholarship statement by Friday', messageKey: 'demo-wa-scholarship' },
    },
    {
      sender: 'Vishal',
      chat_name: 'Weekend Riders',
      timestamp: daysAgo(3, 21, 15),
      content: 'Voice note\nThe Sunday ride starts at 6 AM from the usual gate; bring the spare toolkit.',
      message_type: 'audio',
      classification: 'personal',
      decision: 'review',
      priority: 'low',
      ai_reasoning: 'Social plan with weak actionability; keep for review rather than creating a task automatically.',
      metadata: {
        messageKey: 'demo-wa-ride-audio',
        mediaType: 'audio',
        audioAnalysis: {
          transcript: 'The Sunday ride starts at 6 AM from the usual gate; bring the spare toolkit.',
          summary: 'Sunday ride logistics and toolkit reminder.',
          language: 'en',
          hasActionable: true,
          mimeType: 'audio/wav',
        },
      },
    },
    {
      sender: 'DevNews Digest',
      chat_name: null,
      timestamp: daysAgo(4, 8, 5),
      content: 'This week in developer tools\nAI coding agents, TypeScript performance, and a new release radar.',
      message_type: 'text',
      classification: 'ignore',
      decision: 'ignore',
      priority: 'low',
      ai_reasoning: 'Newsletter content is informational and does not require action.',
      metadata: { messageKey: 'demo-wa-newsletter' },
    },
    {
      sender: 'Nisha',
      chat_name: 'Hackathon Team',
      timestamp: daysAgo(5, 14, 12),
      content: 'Prototype rehearsal moved\nCan you own the demo script and record a backup video before Saturday noon?',
      message_type: 'text',
      classification: 'work',
      decision: 'create',
      priority: 'medium',
      ai_reasoning: 'Clear ownership and deadline for demo preparation.',
      metadata: { suggestedTask: 'Record the backup hackathon demo video', messageKey: 'demo-wa-hackathon' },
    },
    {
      sender: 'Library Notice',
      chat_name: 'SSN Library',
      timestamp: daysAgo(6, 11, 0),
      content: 'Book due reminder\n“Designing Data-Intensive Applications” is due tomorrow. Renew or return it at the circulation desk.',
      message_type: 'text',
      classification: 'study',
      decision: 'create',
      priority: 'medium',
      ai_reasoning: 'Library due-date reminder has a concrete return/renewal action.',
      metadata: { suggestedTask: 'Renew or return the DDIA library book', messageKey: 'demo-wa-library' },
    },
  ];

  const storedMessages = [];
  const insertionOrder = messageSeeds
    .map((seed, index) => ({ seed, index }))
    .sort((a, b) => a.seed.timestamp.localeCompare(b.seed.timestamp));
  for (const { seed, index } of insertionOrder) {
    storedMessages[index] = await hybridMessageStore.add({
      ...seed,
      created_at: seed.timestamp,
    }, userId);
  }

  const actionSeeds = [
    {
      messageIndex: 0,
      title: 'Finish the payment-retry patch before 6 PM',
      description: 'Post the signed build link in Product Studio before the release freeze.',
      priority: 'urgent' as const,
      status: 'pending' as const,
      category: 'work' as const,
      dueDate: dateInDays(0),
      dueTime: '18:00',
      tags: ['release', 'payment'],
      aiConfidence: 0.94,
      createdAt: daysAgo(0, 9, 21),
    },
    {
      messageIndex: 1,
      title: 'Confirm the interview joining location',
      description: 'Reply to HR today with the preferred joining location for tomorrow\'s systems-design interview.',
      priority: 'urgent' as const,
      status: 'pending' as const,
      category: 'work' as const,
      dueDate: dateInDays(0),
      dueTime: '17:00',
      tags: ['interview'],
      aiConfidence: 0.91,
      createdAt: daysAgo(0, 8, 45),
    },
    {
      messageIndex: 2,
      title: 'Review the solar filament validation split',
      description: 'Check augmentations and leakage risks before the ML study-group evening call.',
      priority: 'high' as const,
      status: 'in_progress' as const,
      category: 'study' as const,
      dueDate: dateInDays(1),
      dueTime: '18:30',
      tags: ['ml', 'dataset'],
      aiConfidence: 0.88,
      createdAt: daysAgo(0, 8, 2),
    },
    {
      messageIndex: 4,
      title: 'Renew the hostel insurance',
      description: 'Complete the renewal before Sunday and keep the receipt.',
      priority: 'medium' as const,
      status: 'pending' as const,
      category: 'personal' as const,
      dueDate: dateInDays(4),
      dueTime: null,
      tags: ['personal', 'admin'],
      aiConfidence: 0.82,
      createdAt: daysAgo(1, 19, 33),
    },
    {
      messageIndex: 5,
      title: 'Send the final scholarship statement',
      description: 'Tighten the systems-project evidence and send the final version to Dr. Meena.',
      priority: 'high' as const,
      status: 'pending' as const,
      category: 'study' as const,
      dueDate: dateInDays(2),
      dueTime: '12:00',
      tags: ['scholarship', 'writing'],
      aiConfidence: 0.9,
      createdAt: daysAgo(2, 16, 44),
    },
    {
      messageIndex: 8,
      title: 'Record the backup hackathon demo video',
      description: 'Own the demo script and record a backup video before Saturday noon.',
      priority: 'medium' as const,
      status: 'completed' as const,
      category: 'work' as const,
      dueDate: dateInDays(-1),
      dueTime: '12:00',
      tags: ['hackathon', 'demo'],
      aiConfidence: 0.84,
      createdAt: daysAgo(5, 14, 16),
      completedAt: daysAgo(1, 12, 20),
    },
    {
      messageIndex: 2,
      title: 'Review the day\'s ML flashcards',
      description: 'Spaced-repetition deck for the end-sem — recurrence demo: completing this spawns tomorrow\'s instance automatically.',
      priority: 'medium' as const,
      status: 'pending' as const,
      category: 'study' as const,
      dueDate: dateInDays(0),
      dueTime: '21:00',
      recurrence: 'daily' as const,
      tags: ['ml', 'revision'],
      aiConfidence: 0.9,
      createdAt: daysAgo(3, 20, 5),
    },
    {
      messageIndex: 2,
      title: 'Submit the weekly DDIA reading summary',
      description: 'Post the chapter summary in the study-group thread every week.',
      priority: 'medium' as const,
      status: 'pending' as const,
      category: 'study' as const,
      dueDate: dateInDays(3),
      dueTime: '20:00',
      recurrence: 'weekly' as const,
      tags: ['study-group', 'ddia'],
      aiConfidence: 0.87,
      createdAt: daysAgo(4, 11, 30),
    },
  ];

  for (const seed of actionSeeds) {
    const sourceMessage = storedMessages[seed.messageIndex];
    await hybridActionItems.add({
      messageId: sourceMessage.id,
      title: seed.title,
      description: seed.description,
      sender: sourceMessage.sender,
      chatName: sourceMessage.chat_name,
      priority: seed.priority,
      status: seed.status,
      category: seed.category,
      dueDate: seed.dueDate,
      dueTime: seed.dueTime,
      recurrence: (seed as any).recurrence || null,
      tags: seed.tags,
      originalMessage: sourceMessage.content,
      aiConfidence: seed.aiConfidence,
      completedAt: seed.completedAt || null,
      source: 'whatsapp',
      createdAt: seed.createdAt,
      updatedAt: seed.completedAt || seed.createdAt,
    }, userId);
  }

  log.success('Demo productivity dataset seeded', `${messageSeeds.length} WhatsApp messages, ${getDemoGmailMessages().length} Gmail messages and ${actionSeeds.length} action items`);
  return true;
}
