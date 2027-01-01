---
"@flow-state-dev/ui": patch
"@flow-state-dev/workstation": patch
---

A reply's `<details>` and `<summary>` draw as a section you open, in Workstation's chat and in the UI registry's `message-response` (FIX-3552). What is inside is Markdown, whether or not the tags have blank lines around them, and a section you opened stays open while the reply streams. `MarkdownText` still shows every other HTML tag as text. `message-response` now installs a second file, `message-details`. Docs: `packages/ui/README.md`.
