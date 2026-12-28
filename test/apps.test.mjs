import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

// Both apps have the same functions. Whatever is new nearly always brings a text, so a text that only one app uses means that the other one was forgotten.
// Only for what the other system does by itself, or says in its own way:
const ONLY = {
  ios: ['Large photo', 'It is already gone', 'As', 'I accept', 'My position',
    // Read aloud for what can be pulled on the map. The map of Android is one picture.
    'Shape', 'Move', 'Turn', 'Size'],
  android: ['Description', 'This search is closed.', 'task', 'Next', 'Saved', 'asked', 'You', 'One more', 'One fewer',
    'Location is off on this phone. Turn it on in Settings.', 'Google Play services are missing or don’t answer, so this phone can’t get notifications.',
    // Only Android phones end apps by rules of their own (Steady.kt).
    'Add this app to the ones that never sleep.', 'Set this app to be managed by hand, and turn on everything that appears.', 'Allow this app to start by itself and to run in the background.', 'Recording has stopped', 'Your phone has stopped the app. Tap here to go on.', 'The team can’t see where you are', 'Nothing is being recorded', 'Your phone has not found your position for 5 minutes. Open the app and look.', 'Power saving turns GPS off together with the screen on this phone. Turn it off, or leave the screen on.', 'This phone may stop recording when the screen is off.', 'Phones of this make often stop apps when the screen is off. Set it up once, so that your walk is not cut.', 'Prevent it', 'Keep recording with the screen off', 'Battery', 'Let the app run without limits.', 'Running in the background', 'Battery saving of this app', 'Choose the one without restrictions.', 'Recent apps', 'Lock this app in the list of recent apps, by pulling it down or holding it. Then cleaning up leaves it alone.', 'If your phone stops the app anyway, you get a notification, and one tap goes on.', 'Set up'],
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
