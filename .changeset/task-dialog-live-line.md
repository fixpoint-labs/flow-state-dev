---
"@flow-state-dev/workstation": patch
---

The line at the bottom of a working task's dialog no longer flickers. A long command used to fade out and back about once a second, and the timer jumped from side to side as the words changed; now a narrow shimmer passes over the words and the timer stays at the right edge (FIX-3441).

Docs: none; the line says the same things as before.
