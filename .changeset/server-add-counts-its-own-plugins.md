---
"@flow-state-dev/app": patch
---

On a server for many people, `add` and the Plugins page now list a needed plugin as waiting when only the server owner's personal folder has it (FIX-3400). That server never loads that folder, so before this `add` reported success and the plugin then failed to load. The Plugins page there no longer lists plugins in a person's own folder either.
