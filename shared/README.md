# Shared by the web page and both apps

Change something here once, and it changes everywhere.

- `texts/hu.json`: translations. The English text is the key.
- `colors.json`: `[light, dark]`. System colors of the platforms are not here.
- `icon.svg`: app icon. The first `<rect>` is the background, the rest is the mark, drawn with paths, circles and lines.
- The map styles come from `public/js/style.js` (web and Android; iOS shows Apple's map).

`build.mjs` writes what each platform needs, and the builds run it: npm before `start` and `e2e`, Xcode and Gradle on every build.
The files of the web page are committed, because the server also starts without npm: after a change run `npm run shared` and commit them too. `npm test` fails when they are out of date.
