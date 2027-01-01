---
"@flow-state-dev/react": patch
"@flow-state-dev/workstation": patch
---

Workstation's chat shows a new reply from its first words (FIX-3512). While you're at the end, what fits in view moves nothing, and the view glides down only as far as a longer reply needs. A reply too tall for the view rests with its top in view, and *Jump to latest* takes you to the rest. `useJumpToLatest`'s `follow` works this way now instead of staying at the end, and returns `line(key)`: spread it on each line of the feed, so it knows where one starts. Docs: `packages/react/README.md`.
