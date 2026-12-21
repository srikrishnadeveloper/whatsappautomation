// Bounded external calls: fetch() has no default timeout, so a stalled
// Google/GitHub connection would hold Gmail sync or wiki-export open
// indefinitely — the sync worker stalls and every dependent read is stuck
// behind it. AbortSignal.timeout additionally cancels the underlying
// request instead of only losing the race.
export const GATEWAY_TIMEOUT_MS = 15000;

export function fetchWithTimeout(input: string | URL, init?: RequestInit, ms: number = GATEWAY_TIMEOUT_MS): Promise<Response> {
  return fetch(input, { ...init, signal: AbortSignal.timeout(ms) });
}
