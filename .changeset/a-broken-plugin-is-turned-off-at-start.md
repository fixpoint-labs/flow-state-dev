---
"@flow-state-dev/app": minor
"@flow-state-dev/workstation": minor
---

A plugin Workstation can't start with is turned off, and everything else starts. Before, one such plugin, built against an older FSD for instance, stopped the app. Its files, settings and data are kept. The page says which plugins were turned off, and the Plugins screen says why, with **Review and turn on** to try again; installing an updated version turns it on too. A start that fails on anything else still fails, and turns nothing off. FIX-3515

`startPlugins(from, start)` (`@flow-state-dev/app/host`) gives any app on the app kit the same: wrap the start hook's build in it, and make each plugin's kit through the `instance` it hands over.
