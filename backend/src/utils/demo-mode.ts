/**
 * Demo mode is a credential-free local review surface. It must NEVER activate
 * in a production deployment: a single stray DEMO_BYPASS=1 env var on the host
 * would otherwise weaken auth, ownership locks, and data isolation. Centralize
 * the check so every call site inherits the production guard.
 */
export function isDemoMode(): boolean {
  return process.env.DEMO_BYPASS === '1' && process.env.NODE_ENV !== 'production';
}
