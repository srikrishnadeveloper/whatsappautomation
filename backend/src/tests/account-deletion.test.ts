/**
 * Account deletion is a privacy-critical completeness contract: every
 * user-data table must be swept, failures must surface honestly (never
 * implied success), and missing-table tolerance must not mask real errors.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { deleteUserOwnedData, deleteAuthUserAccount, USER_DATA_TABLES } from '../services/account-deletion';

function fakeDb(errorByTable: Record<string, any> = {}) {
  const deleted: string[] = [];
  return {
    deleted,
    from(table: string) {
      return {
        delete() {
          return {
            eq(_col: string, _id: string) {
              deleted.push(table);
              const err = errorByTable[table];
              return Promise.resolve({ error: err || null });
            },
          };
        },
      };
    },
  };
}

test('every registered table is swept with the user id', async () => {
  const db = fakeDb();
  const failures = await deleteUserOwnedData(db, 'user-1');
  assert.equal(failures.length, 0);
  assert.deepEqual(deletedSorted(db.deleted), deletedSorted([...USER_DATA_TABLES]));
});
function deletedSorted(arr: string[]) { return [...arr].sort(); }

test('real errors are reported per-table, never swallowed', async () => {
  const db = fakeDb({ messages: { message: 'permission denied' } });
  const failures = await deleteUserOwnedData(db, 'user-1');
  assert.equal(failures.length, 1);
  assert.ok(failures[0].includes('messages'));
  assert.ok(failures[0].includes('permission denied'));
});

test('missing-table errors are tolerated — deployments missing migrations', async () => {
  const db = fakeDb({ media_cache_refs: { code: '42P01', message: 'relation does not exist' } });
  const failures = await deleteUserOwnedData(db, 'user-1');
  assert.equal(failures.length, 0);
});

test('the table registry covers every private-data surface', () => {
  const tables = [...USER_DATA_TABLES];
  for (const required of ['messages', 'action_items', 'ai_chat_history', 'user_memory', 'gmail_tokens']) {
    assert.ok(tables.includes(required as any), `${required} missing from deletion sweep — privacy residue`);
  }
});

test('auth deletion without service role is an honest failure', async () => {
  const result = await deleteAuthUserAccount('user-1', null, false);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.status, 503);
});
