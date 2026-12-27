import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';

test('the generated files of the web page match shared/', () => {
  execFileSync(process.execPath, [path.join(import.meta.dirname, '../shared/build.mjs'), 'check'], { stdio: 'pipe' });
});
