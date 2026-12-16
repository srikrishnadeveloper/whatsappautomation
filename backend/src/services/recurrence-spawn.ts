// Completing a recurring item spawns its next instance, due one interval after
// the original schedule (rolled forward past today). Shared by every
// completion path: the REST routes (PATCH status toggles and /complete) and
// the WhatsApp command loop. Spawning must never fail the completion itself.
import { hybridActionItems } from './hybrid-action-items';
import { nextRecurrenceDueDate } from './recurrence';

export async function spawnNextRecurrence(item: any, userId?: string, jwt?: string): Promise<any | null> {
  if (!item?.recurrence) return null;
  try {
    // Uncompleting and re-completing must not duplicate the series: if a
    // pending instance with the same title and recurrence already exists,
    // the next occurrence is already on the list.
    const existing = await hybridActionItems.getAll({ status: 'pending', userId, jwt });
    const dupe = existing?.data?.find((candidate: any) =>
      candidate.id !== item.id && candidate.title === item.title && candidate.recurrence === item.recurrence);
    if (dupe) return null;
    return await hybridActionItems.add({
      messageId: item.messageId,
      title: item.title,
      description: item.description,
      priority: item.priority,
      category: item.category,
      dueDate: nextRecurrenceDueDate(item.dueDate, item.recurrence),
      dueTime: item.dueTime,
      recurrence: item.recurrence,
      tags: item.tags || [],
      sender: item.sender || 'Manual',
      chatName: item.chatName || null,
      originalMessage: item.originalMessage || item.title,
      aiConfidence: item.aiConfidence ?? null,
      status: 'pending',
      completedAt: null,
    } as any, userId, jwt);
  } catch (spawnError: any) {
    console.error('Recurrence spawn failed:', spawnError.message);
    return null;
  }
}
