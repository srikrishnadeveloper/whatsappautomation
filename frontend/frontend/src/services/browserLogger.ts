/**
 * browserLogger — mirrors every backend console log into the browser DevTools console.
 * Connects to /api/whatsapp/logs (SSE) and prints each line with a coloured prefix.
 * Open DevTools → Console to see the full live pipeline output.
 */

import { API_BASE } from './api';
import { connectAuthSSE, AuthSSEConnection } from './authSSE';

const PREFIX = '%c[SERVER]';
const STYLE  = 'color:#22d3ee;font-weight:bold;font-family:monospace';

let es: AuthSSEConnection | null = null;

function connect() {
  if (es) return;                       // already connected

  es = connectAuthSSE(`${API_BASE}/whatsapp/logs`, (_eventName, data) => {
    try {
      const { line } = JSON.parse(data) as { line: string };
      if (!line || line.trim() === '') return;
      // Print each non-empty text line individually
      line.split('\n').forEach(l => {
        const t = l.trimEnd();
        if (t) console.log(PREFIX, STYLE, t);
      });
    } catch { /* ignore parse errors */ }
  });

  console.log(PREFIX, STYLE, '── browser log stream connected ──');
}

/** Call once at app start (after the user is authenticated). */
export function startBrowserLogger() {
  connect();
}

/** Tear down the stream (e.g. on logout). */
export function stopBrowserLogger() {
  es?.close();
  es = null;
}
