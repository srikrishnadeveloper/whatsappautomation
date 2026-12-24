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
 * Consecutive reconnect attempts back off exponentially and are capped. A
 * stream that stayed open for a meaningful period starts again at the base
 * delay; rapid connect/close flapping continues up the ladder instead of
 * becoming fixed-rate polling.
 */
export function sseRetryDelayMs(baseRetryMs: number, consecutiveFailures: number, maxRetryMs = 30_000): number {
  const base = Math.max(1, baseRetryMs);
  const failureCount = Number.isFinite(consecutiveFailures) ? Math.max(1, Math.floor(consecutiveFailures)) : 1;
  return Math.min(maxRetryMs, base * 2 ** (failureCount - 1));
}

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden;
}

/**
 * Authenticated SSE connection using fetch streaming. Unlike EventSource this
 * sends the bearer token in the Authorization header instead of a query string,
 * keeping tokens out of browser history, analytics, and infrastructure logs.
 *
 * Reconnection is deliberately polite: attempts are non-overlapping, back off
 * after rapid failures, and are not scheduled while the document is hidden.
 * When the page becomes visible again a disconnected stream reconnects at
 * once; streams whose server sends an initial snapshot then reconcile state,
 * and event-only consumers reconcile explicitly.
 */
export function connectAuthSSE(
  url: string,
  onEvent: SSEEventHandler,
  options: { retryMs?: number; onError?: (error: unknown) => void } = {},
): AuthSSEConnection {
  // Browser-local demo: a static fixture has no realtime stream. Connecting
  // would hit the network forever (this client retries politely but
  // indefinitely) — meaningless for an unauthenticated demo visitor and slow
  // against a suspended backend. Return an inert connection instead.
  try {
    if (localStorage.getItem('mindline.browser-demo.active') === '1') {
      return { close() {} };
    }
  } catch {}
  const retryMs = options.retryMs ?? 5000;
  let closed = false;
  let connectionActive = false;
  let consecutiveFailures = 0;
  let abortController: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const clearRetryTimer = () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  };

  const scheduleReconnect = () => {
    if (closed || retryTimer || pageHidden()) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void connect();
    }, sseRetryDelayMs(retryMs, consecutiveFailures));
  };

  const connect = async () => {
    if (closed || connectionActive || pageHidden()) return;
    connectionActive = true;
    abortController = new AbortController();
    let openedAt = 0;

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

      openedAt = Date.now();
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

    const stableOpen = openedAt > 0 && Date.now() - openedAt >= 30_000;
    consecutiveFailures = stableOpen ? 1 : consecutiveFailures + 1;
    connectionActive = false;
    abortController = null;
    scheduleReconnect();
  };

  const onVisibilityChange = () => {
    if (closed) return;
    if (pageHidden()) {
      // Do not turn a hidden tab into a reconnect loop. An already-open stream
      // can stay open; only pending retry requests are cancelled.
      clearRetryTimer();
      return;
    }
    if (!connectionActive && !retryTimer) void connect();
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  void connect();

  return {
    close() {
      closed = true;
      clearRetryTimer();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      abortController?.abort();
    },
  };
}
