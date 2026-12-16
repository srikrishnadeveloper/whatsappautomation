/**
 * Demo seed data for the explicit local demo mode (DEMO_BYPASS=1).
 * Fictional, non-sensitive content so the UI can be reviewed end-to-end
 * without real WhatsApp/Gmail data. Never active in production because the
 * auth middleware refuses DEMO_BYPASS there and this module is only invoked
 * under the same flag.
 */

import { hybridMessageStore } from './hybrid-message-store';
import { hybridActionItems } from './hybrid-action-items';

const DEMO_USER = 'demo-user';

function isoDaysAgo(days: number, hour = 10, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

function dateInDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export async function seedDemoData(): Promise<void> {
  try {
    const existing = await hybridMessageStore.getAll({ userId: DEMO_USER, limit: 1 });
    if (existing.total > 0) return; // already seeded this process lifetime

    const messages: Array<[string, string, string, string, string, string, number]> = [
      // sender, chatName, content, classification, decision, priority, daysAgo
      ['+91 98765 43210', 'Amma', 'Mama, did you eat? Call me when you are free. Also your father asked about the train tickets for next week.', 'personal', 'create', 'high', 0],
      ['+91 91234 56789', 'DBMS Project Group', 'Guys, the ER diagram final version is due tomorrow 5pm. @sri can you finish the normalization part tonight?', 'study', 'create', 'urgent', 0],
      ['+91 99876 54321', 'Hari', 'Bro are you coming to the hackathon planning meet at 6? We need to finalize the idea pitch.', 'work', 'create', 'high', 0],
      ['+91 94455 11223', 'Placement Cell', 'Reminder: Infosys pre-placement talk registration closes Friday. Update your resume in the portal before then.', 'work', 'create', 'medium', 1],
      ['+91 90031 22233', 'Priya', 'Sent you the OS lab record format. Submit before Monday or marks get cut apparently.', 'study', 'create', 'high', 1],
      ['+91 98840 33211', 'Anna', 'Laptop charger you ordered arrived. Come pick it up when you come home this weekend.', 'personal', 'ignore', 'low', 1],
      ['+91 90922 44556', 'CSE Section A', 'Class test 2 for Probability and Statistics on Wednesday, portions units 3 and 4. Prepare the important theorems.', 'study', 'create', 'high', 2],
      ['+91 97100 55667', 'Karthik', 'Machi, badminton at 5:30 tomorrow? Book the court if yes.', 'personal', 'ignore', 'low', 2],
      ['+91 94441 66778', 'Railway Enquiry', 'PNR status update: your booking is confirmed. Coach B4, seat 33.', 'personal', 'ignore', 'low', 3],
      ['+91 99520 77889', 'AI Club', 'Paper reading session this Saturday — attention is all you need. Bring one question each.', 'study', 'create', 'medium', 3],
      ['+91 98410 88990', 'Warden Office', 'Hostel day scholars must update out-pass details before 8pm daily.', 'work', 'ignore', 'low', 4],
      ['+91 90032 99001', 'Deepak', 'That internship application you asked about — deadline is the 20th. Apply with the referral link I sent.', 'work', 'create', 'urgent', 4],
      ['+91 98847 12345', 'Amma', 'Voice note transcript: paati asked whether you are coming for the function next month, tell me yes or no so I can inform them.', 'personal', 'create', 'medium', 5],
      ['+91 91766 23456', 'Study Group', 'Can someone share the unit 2 DBMS notes? Exam is close and I missed the last lecture.', 'study', 'ignore', 'low', 6],
    ];

    for (const [sender, chatName, content, classification, decision, priority, daysAgo] of messages) {
      await hybridMessageStore.add({
        sender,
        chat_name: chatName,
        timestamp: isoDaysAgo(daysAgo, 9 + (daysAgo % 8), (daysAgo * 17) % 60),
        content,
        message_type: 'text',
        classification,
        decision,
        priority,
        ai_reasoning: 'Demo classification',
        metadata: {},
      }, DEMO_USER);
    }

    const items: Array<[string, string, string, 'urgent' | 'high' | 'medium' | 'low', 'work' | 'study' | 'personal' | 'other', number, string[]]> = [
      // title, description, sender, priority, category, dueInDays, tags
      ['Finish DBMS normalization part', 'Complete the 3NF/BCNF section of the ER diagram final version and share in the project group before 5pm tomorrow.', 'DBMS Project Group', 'urgent', 'study', 1, ['college', 'dbms', 'deadline']],
      ['Register for Infosys pre-placement talk', 'Update resume in the placement portal and register before Friday.', 'Placement Cell', 'high', 'work', 2, ['placement', 'career']],
      ['Prepare for Probability class test', 'Units 3 and 4 — focus on the important theorems. Test on Wednesday.', 'CSE Section A', 'high', 'study', 1, ['exam', 'college']],
      ['Apply for internship with referral', 'Use the referral link Deepak sent. Deadline is the 20th.', 'Deepak', 'urgent', 'work', 4, ['internship', 'career', 'urgent']],
      ['Submit OS lab record', 'Use the format Priya sent. Hard deadline Monday.', 'Priya', 'medium', 'study', 4, ['college', 'lab']],
      ['Reply to Amma about family function', 'Confirm yes/no for next month function so paati can be informed.', 'Amma', 'medium', 'personal', 2, ['family']],
      ['Finalize hackathon idea pitch', 'Meet at 6pm with the team and lock the pitch narrative.', 'Hari', 'high', 'work', 0, ['hackathon', 'team']],
      ['Book train tickets home', 'Father asked about tickets for next week — book before prices jump.', 'Amma', 'medium', 'personal', -1, ['travel', 'family']],
      ['Read attention paper for AI club', 'Bring one question to the Saturday paper reading session.', 'AI Club', 'low', 'study', 3, ['ai', 'reading']],
    ];

    for (const [title, description, sender, priority, category, dueInDays, tags] of items) {
      await hybridActionItems.add({
        messageId: null,
        title,
        description,
        sender,
        chatName: sender,
        priority,
        status: dueInDays < 0 ? 'pending' : 'pending',
        category,
        dueDate: dateInDays(dueInDays),
        dueTime: null,
        tags,
        originalMessage: null,
        aiConfidence: 0.85,
        completedAt: null,
      } as any, DEMO_USER);
    }

    // One completed item so the completed section renders too
    const completed = await hybridActionItems.add({
      messageId: null,
      title: 'Collect laptop charger from Anna',
      description: 'Picked up over the weekend.',
      sender: 'Anna',
      chatName: 'Anna',
      priority: 'low',
      status: 'completed',
      category: 'personal',
      dueDate: dateInDays(-2),
      dueTime: null,
      tags: ['family'],
      originalMessage: null,
      aiConfidence: 0.8,
      completedAt: isoDaysAgo(1),
    } as any, DEMO_USER);
    void completed;

    console.log('🌱 Demo data seeded for demo-user');
  } catch (error: any) {
    console.error('Demo seed failed:', error.message);
  }
}
