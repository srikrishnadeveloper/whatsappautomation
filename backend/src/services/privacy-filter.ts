/**
 * Shared AI privacy filter. Removes newsletter spam, explicitly private
 * messages, and blocked senders before message content is sent to an AI model.
 */

import { bareJidIdentity, getBlockedSenders } from './privacy-settings';

export async function filterPrivateMessages(
  messages: any[],
  userId: string,
  jwt?: string,
): Promise<any[]> {
  // Only remove newsletter/channel spam and explicitly blocked senders.
  // DO NOT filter on classification='private' — that just means it's a personal/DM chat,
  // and the user absolutely wants their own AI to see their personal messages.
  let filtered = messages.filter(m => {
    if (m.metadata?.private === true) return false;
    const sender: string = m.sender || '';
    const chatName: string = m.chat_name || '';
    if (sender.endsWith('@newsletter')) return false;
    if (chatName.endsWith('@newsletter')) return false;
    if (sender.includes('@newsletter')) return false;
    return true;
  });

  try {
    const blocked = await getBlockedSenders(userId, jwt);
    if (blocked.length > 0) {
      const blockedJids = new Set(blocked.map(b => b.jid));
      const blockedBare = new Set(blocked.map(b => bareJidIdentity(b.jid)));

      filtered = filtered.filter(m => {
        const sender: string = m.sender || '';
        const chatName: string = m.chat_name || '';
        const senderBare = bareJidIdentity(sender);
        const chatBare = bareJidIdentity(chatName);

        for (const jid of blockedJids) {
          if (sender === jid || chatName === jid) return false;
        }
        for (const bare of blockedBare) {
          if (senderBare === bare || chatBare === bare) return false;
        }
        return true;
      });
    }
  } catch (error) {
    // Privacy controls must fail closed. If the blocked-sender list cannot be
    // loaded, AI retrieval must not risk exposing messages the user blocked.
    console.error('Blocked-sender privacy filter failed:', error);
    return [];
  }

  return filtered;
}
