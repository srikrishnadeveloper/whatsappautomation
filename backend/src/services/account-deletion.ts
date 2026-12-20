/**
 * Best-effort complete deletion of user-owned rows.
 *
 * Several tables also have ON DELETE CASCADE from auth.users, but deployments
 * can be missing migrations or the service-role key needed to delete the auth
 * user. Explicitly sweeping owner-scoped tables ensures account deletion does
 * not leave private message/memory/chat residue behind.
 */

import { hasSupabaseServiceRole, supabaseAdmin } from '../config/supabase';

export const USER_DATA_TABLES = [
  'messages',
  'action_items',
  'gmail_messages',
  'gmail_tokens',
  'gmail_sync_state',
  'ai_chat_history',
  'user_memory',
  'media_cache_refs',
  'privacy_blocked_senders',
  'whatsapp_sessions',
  'activity_logs',
  'profiles',
] as const;

const USER_ID_COLUMN_BY_TABLE: Record<string, string> = {
  profiles: 'id',
};

function isMissingTableError(error: any): boolean {
  return error?.code === '42P01' || /does not exist/i.test(String(error?.message || ''));
}

export async function deleteUserOwnedData(db: any, userId: string): Promise<string[]> {
  const failures: string[] = [];
  for (const table of USER_DATA_TABLES) {
    try {
      const { error } = await db.from(table).delete().eq(USER_ID_COLUMN_BY_TABLE[table] || 'user_id', userId);
      if (error && !isMissingTableError(error)) {
        failures.push(`${table}: ${error.message}`);
      }
    } catch (err: any) {
      if (!isMissingTableError(err)) {
        failures.push(`${table}: ${err?.message || 'unknown error'}`);
      }
    }
  }
  return failures;
}

export type AuthUserDeletionResult =
  | { ok: true }
  | { ok: false; status: number; message: string };

/**
 * Delete the Supabase auth identity itself through an injectable admin seam.
 * Missing service-role configuration or an admin API failure is a real failed
 * deletion, never an implied success.
 */
export async function deleteAuthUserAccount(
  userId: string,
  adminClient: any = supabaseAdmin,
  serviceRoleConfigured: boolean = hasSupabaseServiceRole(),
): Promise<AuthUserDeletionResult> {
  if (!serviceRoleConfigured || !adminClient) {
    return {
      ok: false,
      status: 503,
      message: 'auth user deletion requires SUPABASE_SERVICE_ROLE_KEY',
    };
  }

  try {
    const { error } = await adminClient.auth.admin.deleteUser(userId);
    if (error) {
      return { ok: false, status: 500, message: 'auth user deletion failed' };
    }
    return { ok: true };
  } catch {
    return { ok: false, status: 500, message: 'auth user deletion failed' };
  }
}
