---
"@flow-state-dev/react": patch
"@flow-state-dev/workstation": patch
---

Workstation's chat view follows new content while you're at the end, and stays where it is once you scroll up (FIX-3470). It's also more compact: steps are one quiet line that stays folded until you open it, your own lines are a neutral bubble with their time on hover, and reports and results are smaller. A small stack of ticks at the top left has one tick for each line you sent. Point at it for the list, and pick one to go there. `useJumpToLatest` takes `follow` (off by default, so other feeds still never move) and returns `show(key)`, which scrolls to an entry. Docs: `packages/react/README.md`, `packages/ui/README.md` (its `toolRunOpen` helper is gone).
