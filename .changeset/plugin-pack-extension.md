---
"@flow-state-dev/app": minor
---

A plugin pack is one file named `<name>-<version>.fsd-plugin` (FIX-3156). `plugins pack` writes that name. The upload route, the Plugins screen's file picker and its export download use it, and a desktop app opens it on a double-click: an OS reads only a file's last extension.

- **`PLUGIN_PACK_EXTENSION`** (`@flow-state-dev/app/react`): `".fsd-plugin"`, for an app that names, filters or recognizes pack files.
