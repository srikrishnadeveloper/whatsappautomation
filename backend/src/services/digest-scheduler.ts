/**
 * Proactive morning digest — the third leg of the product loop. MindLine
 * starts passive (extracts tasks), becomes interactive (WhatsApp commands),
 * and with this becomes an assistant: a brief good-morning message in the
 * owner's self-chat with what's due today and what's overdue.
 *
 * Design constraints:
 * - Silence beats noise: nothing is sent when there are no due/overdue tasks.
 * - At most one digest per day, persisted across restarts.
 * - The target window is morning in the owner's timezone. Render runs UTC;
 *   DIGEST_UTC_OFFSET_MINUTES configures the local offset (default +330 IST).
 * - Only ever sends when WhatsApp is connected; failure is logged, never thrown.
 * - Opt-out: set DAILY_DIGEST_ENABLED=false — documented in README/.env.example.
 */

import fs from 'fs';
import path from 'path';
import { hybridActionItems } from './hybrid-action-items';
import { getSessionOwner, sendSelfChatMessage, isWhatsAppConnected, getSelfChatJidFallback } from './whatsapp-integrated';

const STATE_DIR = path.join(__dirname, '../../_IGNORE_session');
const DIGEST_STATE_FILE = path.join(STATE_DIR, 'digest-state.json');

function loadDigestState(): { lastSentDate: string | null; selfJid: string | null } {
  try {
    return { lastSentDate: null, selfJid: null, ...JSON.parse(fs.readFileSync(DIGEST_STATE_FILE, 'utf-8')) };
  } catch {
    return { lastSentDate: null, selfJid: null };
  }
}

function saveDigestState(patch: Partial<{ lastSentDate: string | null; selfJid: string | null }>) {
  try {
    if (!fs.existsSync(STATE_DIR)) fs.mkdirSync(STATE_DIR, { recursive: true });
    const merged = { ...loadDigestState(), ...patch };
    fs.writeFileSync(DIGEST_STATE_FILE, JSON.stringify(merged));
  } catch {
    // Persistence failure is non-fatal — worst case a duplicate after restart.
  }
}

// Remember the self-chat jid whenever a command arrives — the only moment we
// observe it with certainty, since lid-format accounts cannot be reconstructed.
export function noteSelfChatJid(jid: string) {
  if (jid && jid !== loadDigestState().selfJid) saveDigestState({ selfJid: jid });
}

export function localNow(): Date {
  const offsetMin = parseInt(process.env.DIGEST_UTC_OFFSET_MINUTES || '330', 10);
  return new Date(Date.now() + offsetMin * 60 * 1000);
}

function localDateString(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function composeDigest(pending: any[], todayStr: string): string | null {
  const overdue = pending.filter((i) => i.dueDate && i.dueDate < todayStr);
  const dueToday = pending.filter((i) => i.dueDate === todayStr);
  if (!overdue.length && !dueToday.length) return null;

  const lines: string[] = ['☀️ Good morning — here is your day at a glance:'];
  if (dueToday.length) {
    lines.push('', `📅 Due today (${dueToday.length}):`);
    dueToday.slice(0, 5).forEach((i, n) => lines.push(`${n + 1}. ${i.title}`));
    if (dueToday.length > 5) lines.push(`…and ${dueToday.length - 5} more`);
  }
  if (overdue.length) {
    lines.push('', `⚠️ Overdue (${overdue.length}):`);
    overdue.slice(0, 3).forEach((i) => lines.push(`• ${i.title} (${i.dueDate})`));
    if (overdue.length > 3) lines.push(`…and ${overdue.length - 3} more`);
  }
  lines.push('', 'Reply "done <task name>" as you finish things. Have a good one!');
  return lines.join('\n');
}

// Bounded morning window [8, 12) in the owner's local time: without an upper
// bound a server restart at 9pm would deliver the "good morning" digest at
// night. Exported for tests; `now` must already be offset-shifted via localNow.
export function inDigestWindow(now: Date): boolean {
  const hour = now.getUTCHours();
  return hour >= 8 && hour < 12;
}

async function maybeSendDigest(): Promise<void> {
  try {
    if (process.env.DAILY_DIGEST_ENABLED === 'false') return;
    if (!isWhatsAppConnected()) return;

    const now = localNow();
    const todayStr = localDateString(now);
    if (!inDigestWindow(now)) return;

    const state = loadDigestState();
    if (state.lastSentDate === todayStr) return;

    const ownerId = getSessionOwner();
    if (!ownerId) return;

    const result = await hybridActionItems.getAll({ status: 'pending', userId: ownerId, limit: 200 });
    const digest = composeDigest(result?.data || [], todayStr);
    if (!digest) {
      // Nothing worth saying — still mark the day so we don't re-check hourly.
      saveDigestState({ lastSentDate: todayStr });
      return;
    }

    // Prefer the jid observed from an actual self-chat command (certain), and
    // fall back to the standard <number>@s.whatsapp.net reconstruction — for
    // lid-format accounts the observed value is the only reliable one, but
    // the number jid resolves for typical accounts. Worst case a send fails
    // silently and the digest simply doesn't arrive that day.
    const jid = state.selfJid || getSelfChatJidFallback();
    if (!jid) return;

    const sent = await sendSelfChatMessage(jid, digest);
    if (sent) {
      saveDigestState({ lastSentDate: todayStr });
      console.log('📬 Morning digest sent to self-chat');
    }
  } catch (error: any) {
    console.error('Digest scheduler tick failed:', error.message);
  }
}

let digestTimer: ReturnType<typeof setInterval> | null = null;

export function startDigestScheduler(): void {
  if (digestTimer) return;
  digestTimer = setInterval(maybeSendDigest, 15 * 60 * 1000);
  digestTimer.unref?.();
  // First tick shortly after startup — covers the "server restarted at 9am" case.
  const initial = setTimeout(maybeSendDigest, 2 * 60 * 1000);
  initial.unref?.();
}

export function stopDigestScheduler(): void {
  if (digestTimer) {
    clearInterval(digestTimer);
    digestTimer = null;
  }
}
