import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { vectors } from '../tools/vectors.mjs';

test('the cases shared with the phone apps match the rules of the server', () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL('./vectors/geo.json', import.meta.url), 'utf8')), JSON.parse(vectors), 'run: node tools/vectors.mjs');
});
