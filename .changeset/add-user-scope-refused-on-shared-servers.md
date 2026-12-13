---
"@flow-state-dev/app": patch
---

On an app that serves many people (`principals: "multi"`), `add --scope user` is now refused with "not yet on shared servers" before anything is fetched, naming `--scope folder` instead. Before, it reported the plugin added into the host's own folder, which such an app never reads (FIX-3216). `addPlugin` takes the same `principals` option, so a server route that calls it refuses the same way.
