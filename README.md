# Jot

Notes and to-do lists that work offline and stay in sync between devices. Notes are plain Markdown files in a **private** GitHub repo that only you can reach. This public repo holds the app, never notes.

## Set up
1. Create a private repo for your notes, for example `jot-notes`.
2. Open the app, tap the settings icon and follow the steps. Each device gets its own key, limited to the notes repo.
3. Install it: on Android, Chrome menu → **Add to Home screen**. On a computer, use the install icon in Chrome's address bar.

## Jotting
- Type a thought at the top of the list. "Goes to" picks the note it lands in, or a header inside it, and starts at Inbox each time you open the app.
- In the Inbox, the arrow next to an item moves it, and anything nested under it, to another note. In other notes, tap a line to see its arrow. You can also move it under another header in the same note.
- Headers are Markdown headings, short lines with a list right below them, and short lines in capitals.

## How sync works
- Every change is saved on the device first, then uploaded after a short pause.
- While open, the app checks for changes every 20 seconds, and whenever you return to it. In Chrome, waiting changes can also upload after you close it.
- Changes from two devices are merged line by line. If both reworded the same line, the note keeps both and tells you.
- Sync refuses to run if the notes repo is public.
- Old versions of every note stay in the notes repo's history.

## Read notes in Claude Code
`bash claude/install.sh your-name/jot-notes` adds a `/notes` command. It only reads: `/notes`, or `/notes multiplayer`.

## Work on the app
No build step. `npm install` once for the tests, then `npm start` serves it at http://127.0.0.1:8123, `npm test` runs the merge and sync tests, `npm run e2e` drives it in a browser (needs Playwright). Run `npm run version` before pushing, so devices pick up the change.
