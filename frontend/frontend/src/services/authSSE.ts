import { getAccessToken } from './api';

export interface AuthSSEConnection {
  close: () => void;
}

type SSEEventHandler = (eventName: string, data: string) => void;

// Exported for oracle tests: the SSE wire-format parser is the frame layer for
// every real-time stream in the app (action events, log mirror). Framing bugs
// here silently drop or corrupt live events — the contract is pinned in
// __tests__/authSSE.test.ts.
export function dispatchSSEBlock(block: string, onEvent: SSEEventHandler) {
  let eventName = 'message';
  const dataLines: string[] = [];

  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) eventName = line.slice(6).trim() || 'message';
    if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
  }

  if (dataLines.length > 0) onEvent(eventName, dataLines.join('\n'));
}

/**
 * Authenticated SSE connection using fetch streaming. Unlike EventSource this
 * sends the bearer token in the Authorization header instead of a query string,
 * keeping tokens out of browser history, analytics, and infrastructure logs.
 */
export function connectAuthSSE(
  url: string,
  onEvent: SSEEventHandler,
  options: { retryMs?: number; onError?: (error: unknown) => void } = {},
): AuthSSEConnection {
  const retryMs = options.retryMs ?? 5000;
  let closed = false;
  let abortController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (closed) return;
    abortController = new AbortController();

    try {
      const token = getAccessToken();
      const response = await fetch(url, {
        headers: {
          Accept: 'text/event-stream',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: abortController.signal,
      });

      if (!response.ok || !response.body) {
        throw new Error(`SSE connection failed with status ${response.status}`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!closed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() || '';
        for (const block of blocks) dispatchSSEBlock(block, onEvent);
      }
    } catch (error) {
      if (!closed) options.onError?.(error);
    }

    if (!closed) {
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void connect();
      }, retryMs);
    }
  };

  void connect();

  return {
    close() {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      abortController?.abort();
    },
  };
}
