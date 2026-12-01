---
"@flow-state-dev/shift-manager": patch
---

Markdown that changes shape with the same text now redraws.

- **A fold that opens shows the whole text.** A message drawn as a one-line preview, then opened to its full body, kept the one-line preview when the text itself hadn't changed. The Markdown view now redraws when anything about how it's drawn changes (one line or a block, compact or not, its styling), not only its text.

Docs: none; no documented behaviour changes.
