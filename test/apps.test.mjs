import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

// Both apps have the same functions. Whatever is new nearly always brings a text, so a text that only one app uses means that the other one was forgotten.
// Only for what the other system does by itself, or says in its own way:
const ONLY = {
  ios: ['Large photo', 'It is already gone', 'As', 'I accept', 'My position'],
  android: ['Description', 'This search is closed.', 'task', 'Next', 'Saved', 'asked', 'You', 'One more', 'One fewer',
    'Location is off on this phone. Turn it on in Settings.', 'Google Play services are missing or don’t answer, so this phone can’t get notifications.'],
};
const code = (end, ...dirs) => dirs.flatMap((d) => readdirSync(d, { recursive: true }).filter((f) => f.endsWith(end) && !f.includes('Generated')).map((f) => readFileSync(`${d}/${f}`, 'utf8'))).join('\n');

test('no app is behind the other one', () => {
  const apps = { ios: code('.swift', 'ios/App', 'ios/Core/Sources'), android: code('.kt', 'android/app/src/main/kotlin', 'android/core/src/main/kotlin') };
  const uses = (app, text) => apps[app].includes(JSON.stringify(text));
  const texts = Object.keys(JSON.parse(readFileSync('shared/texts/hu.json', 'utf8')));
  for (const [app, other] of [['ios', 'android'], ['android', 'ios']]) {
    assert.deepEqual(texts.filter((x) => uses(app, x) && !uses(other, x) && !ONLY[app].includes(x)), [], `only ${app} has these, ${other} needs them too`);
  }
});
