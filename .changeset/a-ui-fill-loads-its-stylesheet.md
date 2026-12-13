---
"@flow-state-dev/app": patch
---

A UI fill that imports a stylesheet is now drawn with it (FIX-3203). The host already built and served the stylesheet, but the page never loaded it, so a plugin's styling did nothing and nothing reported why. Now the fills view lists the stylesheet's address beside the module's, and `UiSlot` (and `useUiSlot`) links it into the page's head as the page's user and draws the fill once both have loaded. If the stylesheet doesn't load, the fill's place shows that as its error, the same as for a module that doesn't load. A fill that imports no stylesheet loads none.
