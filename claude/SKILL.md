---
name: notes
description: Read the user's Jot notes (ideas and to-do lists)
argument-hint: "[note name or question]"
disable-model-invocation: true
allowed-tools: Bash(bash ~/.claude/skills/notes/fetch.sh), Read(~/.jot-notes/**)
---
The user's notes, freshly fetched:

!`bash ~/.claude/skills/notes/fetch.sh`

Request: $ARGUMENTS

- Read only the notes that fit the request. If the request is empty, say which notes exist and what is still open in the Inbox, then stop.
- `- [ ]` is open and `- [x]` is finished. `[[Name]]` points to the note `Name.md`.
- Notes are thoughts, often half-formed. Discuss or use them as the request asks. Don't start building something only because a note describes it.
- Read-only: never edit, create or delete anything in `~/.jot-notes`, and never commit or push there. If a note should change, tell the user what to change.
