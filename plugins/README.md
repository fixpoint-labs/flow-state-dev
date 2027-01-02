# First-party FSD app plugins

This directory is reserved for first-party FSD app-plugin source. Harness- and
third-party-specific tie-ins belong under `integrations/`. Installed FSD plugins
live under `.flow-state/plugins/` in the user or working-root scope.

A Workstation run from a checkout lists every folder here on its Plugins page, under *Discover*, and
there is nothing to register. An installed copy is updated at the next start after a pull, and only to
a higher version, so a change to a plugin's shipped files has to raise `version` in its
`package.json`, and a change to its `kit/` has to commit the `kit/bundle.mjs` that packing it
writes. `packages/app/test/plugins-folder.test.ts` fails otherwise.
