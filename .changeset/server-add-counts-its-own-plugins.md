---
"@flow-state-dev/app": patch
---

On a server for many people, `add` counts only plugins the server loads (FIX-3400).

When a plugin needed another one, `add` also looked in the personal folder of whoever runs the server. A server for many people never loads that folder, so `add` reported success and the plugin then failed to load. `add` and the Plugins page now list the missing plugin as waiting.
