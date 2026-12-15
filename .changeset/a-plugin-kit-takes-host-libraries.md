---
"@flow-state-dev/app": patch
---

A plugin's kit now runs from wherever `add` installed it, such as `~/.flow-state/plugins/<name>/`, with no `node_modules` of its own (FIX-3221). Its bundle's imports of the host libraries (react, react-dom, zod and `@flow-state-dev/*`) resolve to the app's own copies, so its zod schemas are the app's zod; before, start failed with "Cannot find module 'zod'". Any other package a bundle imports by name is refused, naming the package and the plugin: `pack` bundles every other package into the kit.
