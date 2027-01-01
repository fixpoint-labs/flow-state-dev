---
"@flow-state-dev/app": patch
---

Packing a plugin whose folder is reached through a link now writes the same `kit/bundle.mjs` as packing it by its real path (FIX-3533). Before, the built kit named its default export differently, so the committed bundle and its hash changed with the way the folder was named.
