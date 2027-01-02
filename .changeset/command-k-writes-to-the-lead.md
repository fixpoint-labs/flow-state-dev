---
"@flow-state-dev/workstation": minor
---

⌘K in Workstation is easier to read, can be narrowed, and sends a message (FIX-3587).

- A teammate's name is drawn in full, beside its picture; its description gives way instead. The window is wider.
- Teammates, Sessions and Pages each keep their own group. Tab, or a click, narrows the results to one of them and keeps what you typed. Sessions are listed latest first, with the closed ones last.
- Pages lists plugins' pages and now Plugins and Settings too.
- A search can name more than one thing: "writer notes" finds Writer's session Release Notes.
- Type `>` and a message to send the lead a line from wherever you are. Enter sends it and leaves you where you were, and ⌘Enter (Ctrl+Enter) sends it and opens the conversation. If it doesn't go, the words are kept.

Docs: `packages/workstation/README.md` (a new line on ⌘K, its Tab filter and `>`; the app lists its keys under `?`).
