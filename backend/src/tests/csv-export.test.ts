import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell } from '../utils/csv';

test('plain text is quoted', () => {
  assert.equal(csvCell('hello'), '"hello"');
});

test('null and undefined become empty quoted cells', () => {
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(undefined), '""');
});

test('embedded quotes are doubled', () => {
  assert.equal(csvCell('she said "hi"'), '"she said ""hi"""');
});

test('formula-leading characters are neutralized', () => {
  for (const prefix of ['=', '+', '-', '@', '\t', '\r']) {
    const out = csvCell(`${prefix}SUM(A1:A2)`);
    assert.ok(out.startsWith('"\''), `cell starting with ${JSON.stringify(prefix)} should be quote-prefixed, got ${out}`);
  }
});

test('formula chars not at the start are left alone', () => {
  assert.equal(csvCell('a=b'), '"a=b"');
  assert.equal(csvCell('cost +5'), '"cost +5"');
});

test('numbers stringify', () => {
  assert.equal(csvCell(42), '"42"');
  assert.equal(csvCell(0), '"0"');
});

test('newlines stay inside the quoted cell', () => {
  assert.equal(csvCell('line1\nline2'), '"line1\nline2"');
});
