---
"@flow-state-dev/devtool": patch
---

In the Trace tab, clicking an item row (a tool call, reasoning, a message, an error) now opens that item's detail directly beneath the row, like a block's, instead of in the right-hand panel (FIX-3017). Clicking the row again closes it, and Enter and Space do the same from the keyboard. One detail is open at a time across block and item rows. Under a coding harness block, such as Cursor, Codex or Claude Code, its tool calls and reasoning now read in place. The right-hand panel still shows an item selected from the Stream tab.

Docs: none. The pages that click an item do it on the Stream tab, which still opens the right-hand panel.
