---
"@flow-state-dev/workstation": patch
---

Pointing at a reply in Workstation shows its toolbar above the reply's top right corner, as icons with their words in a tip, so it no longer covers what comes next or runs off the bottom. A plugin's `workstation.replyButtons` fill takes an `icon`, from the same names as a page's; without one the button shows its title's first letter (FIX-3548).
