// SSE client registry for action-item realtime updates, isolated by
// authenticated user. Lives in the service layer so BOTH the REST routes and
// non-HTTP writers (the WhatsApp command loop) can broadcast without a
// circular dependency on the router module.
import type { Response } from 'express';

const sseClients = new Map<string, Set<Response>>();

export function addSseClient(userId: string, client: Response) {
  const clients = sseClients.get(userId) || new Set<Response>();
  clients.add(client);
  sseClients.set(userId, clients);
}

export function removeSseClient(userId: string, client: Response) {
  const clients = sseClients.get(userId);
  if (!clients) return;
  clients.delete(client);
  if (!clients.size) sseClients.delete(userId);
}

export function broadcastActionEvent(userId: string | undefined, event: string, data: any) {
  if (!userId) return;
  const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const clients = sseClients.get(userId);
  if (!clients) return;
  clients.forEach(client => {
    try { client.write(message); } catch { removeSseClient(userId, client); }
  });
}
