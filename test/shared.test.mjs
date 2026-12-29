import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

test('the generated files of the web page match shared/', () => {
  execFileSync(process.execPath, [path.join(import.meta.dirname, '../shared/build.mjs'), 'check'], { stdio: 'pipe' });
});

test('every icon the web asks for by name is in the picture file', () => {
  const root = path.join(import.meta.dirname, '../public'), has = new Set([...readFileSync(path.join(root, 'icons.svg'), 'utf8').matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
  const missing = readdirSync(path.join(root, 'js')).filter((f) => f.endsWith('.js')).flatMap((f) => [...readFileSync(path.join(root, 'js', f), 'utf8').matchAll(/\b(?:icon\(|ic: |icon: )'([a-z0-9-]+)'/g)].map((m) => m[1])).filter((n) => !has.has(n));
  assert.deepEqual([...new Set(missing)], []);
});
