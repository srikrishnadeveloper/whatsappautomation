/**
 * Regression pins for task-action truthfulness in chat responses.
 *
 * `handleTaskAction` returns null only when no task intent exists. Once a task
 * intent exists, action:'none' is meaningful failure/validation evidence — not
 * a reason to hide the outcome and let the AI improvise around it. Internal
 * storage errors must still be generic because this surface reaches the user's
 * conversation UI.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(join(__dirname, '..', '..', 'src', 'routes', 'chat.ts'), 'utf8');

test('task-action outcomes are attached in buffered and streaming responses', () => {
  assert.match(src, /if \(taskAction\) \{\s+chatResponse\.message\.taskAction = taskAction;/);
  assert.match(src, /if \(\(chunk as any\)\.done && taskAction\) \{\s+\(chunk as any\)\.taskAction = taskAction;/);
  assert.equal(
    src.includes("taskAction && taskAction.action !== 'none'"),
    false,
    'hiding action:none outcomes drops validation/storage failure evidence'
  );
});

test('internal task-action errors are generic on the conversation surface', () => {
  assert.match(src, /error: 'Task action failed — please try again'/);
  assert.equal(
    src.includes("error: err.message || 'Task action failed'"),
    false,
    'storage/infrastructure detail must not echo into the user conversation'
  );
});
