import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import path from 'path';

const root = path.resolve(__dirname, '..', '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

test('legacy baseline leaves Gmail tables to the reconciling migrations', () => {
  const schema = read('database/schema.sql');
  assert.equal(schema.includes('CREATE TABLE IF NOT EXISTS gmail_messages'), false);
  assert.match(schema, /obsolete global[\s\S]*gmail_id uniqueness rule/);
});

test('Gmail fix migration is executable SQL and reconciles older table shapes', () => {
  const fixes = read('database/migrations/002_gmail_and_session_fixes.sql');
  assert.equal(fixes.includes('CREATE POLICY IF NOT EXISTS'), false);
  for (const column of ['thread_id', 'to_email', 'body_html', 'metadata', 'synced_at']) {
    assert.match(fixes, new RegExp(`ADD COLUMN IF NOT EXISTS ${column}`));
  }
  assert.match(fixes, /DROP CONSTRAINT IF EXISTS gmail_messages_gmail_id_key/);
  assert.match(fixes, /CREATE UNIQUE INDEX IF NOT EXISTS gmail_messages_user_gmail_unique_idx[\s\S]*ON public\.gmail_messages\(user_id, gmail_id\)/);
  assert.match(fixes, /DROP TRIGGER IF EXISTS update_gmail_messages_updated_at/);
});

test('action item contract migration covers current lifecycle and Gmail provenance', () => {
  const migration = read('database/migrations/007_action_item_contract_alignment.sql');
  assert.match(migration, /UPDATE public\.action_items SET status = 'pending' WHERE status = 'approved'/);
  assert.match(migration, /UPDATE public\.action_items SET status = 'cancelled' WHERE status = 'dismissed'/);
  assert.match(migration, /CHECK \(status IN \('pending', 'in_progress', 'completed', 'cancelled'\)\)/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS source TEXT/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS gmail_message_id UUID/);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS action_items_one_per_gmail_message[\s\S]*ON public\.action_items\(gmail_message_id\)[\s\S]*WHERE gmail_message_id IS NOT NULL/);
});

test('README documents the validated schema migration order including contract alignment', () => {
  const readme = read('../README.md');
  const ordered = [
    'backend/database/schema.sql',
    'backend/database/migrations/001_add_user_auth.sql',
    'backend/database/migrations/002_add_gmail_integration.sql',
    'backend/database/migrations/002_gmail_and_session_fixes.sql',
    'backend/database/migrations/002_privacy_encryption.sql',
    'backend/database/migrations/002_chat_history_media_refs.sql',
    'backend/database/migrations/003_multi_session_chat.sql',
    'backend/database/migrations/004_user_memory.sql',
    'backend/database/migrations/005_action_item_recurrence.sql',
    'backend/database/migrations/006_action_item_spawned_from.sql',
    'backend/database/migrations/007_action_item_contract_alignment.sql',
  ];
  let previous = -1;
  for (const file of ordered) {
    const index = readme.indexOf(file);
    assert.ok(index > previous, `${file} missing or out of order in README setup`);
    previous = index;
  }
  assert.match(readme, /baseline alone is not sufficient/);
});
