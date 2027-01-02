---
"@flow-state-dev/workstation": minor
---

Settings → Coding has *Keys for coding runs* (FIX-3529): the names of the server's variables every coding run is handed, such as `LINEAR_API_KEY`, saved as `workstation.pass`. Below it, each name the server started with shows as set on the server or not. Names only: no key's value is shown or saved. None are handed unless you name them, a key for direct model calls is refused by name, and `WORKSTATION_PASS` pins the field as other variables pin theirs. Like the setup and checks, a saved change applies once `flow-state init` confirms it and the server restarts.

Docs: Workstation settings page (Coding: *Keys for coding runs*).
