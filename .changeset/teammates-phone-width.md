---
"@flow-state-dev/teammates": patch
---

Teammates works on a phone and a tablet: below 1280px wide the teammate's panel (Tasks, Routines) no longer takes a column, so the conversation keeps the width. It opens as a drawer from the button at the right of the conversation's header, closes on Escape or a click outside, and closes when you pick a task so the task's sheet shows. On a phone the composer's row shows its icons without their words, so Send stays on screen (FIX-3260).
