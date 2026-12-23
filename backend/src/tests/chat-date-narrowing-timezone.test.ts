/**
 * Regression pin (2026-12-24): chat date-qualified narrowing ('due today',
 * 'tomorrow', 'this week') must compute days in the owner's local timezone —
 * the original implementation formatted with toISOString() (UTC), making
 * 'today' wrong for the 5.5 hours between IST midnight and UTC midnight.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';

const src = readFileSync(join(__dirname, '..', '..', 'src', 'routes', 'chat.ts'), 'utf8');

test('date narrowing uses owner-local calendar days, not UTC', () => {
  assert.ok(!src.includes('const isoDay = (d: Date) => d.toISOString()'),
    'UTC-sliced isoDay reintroduced — owner-local narrowing broken');
  assert.ok(src.includes('localDateString'),
    'narrowing must route through the owner-local date module');
});
