# @flow-state-dev/app

Run a Flow State app from a folder. `createAppCli` gives your app `init`, `start` and `doctor`, and the app reads its settings, keys and data from that folder's `.flow-state/`.

```bash
npm install @flow-state-dev/app @flow-state-dev/core @flow-state-dev/engine zod tsx
```

Needs Node 22 or later. `@flow-state-dev/react`, `react` and `react-dom` are optional peers for `./react`.

```ts
import { createAppCli } from "@flow-state-dev/app/host";
import { defineKit } from "@flow-state-dev/core";
import { createFlowState } from "@flow-state-dev/engine";
import { z } from "zod";

const noteApp = defineKit({
  name: "note-app",
  config: z.object({ title: z.string().default("Notes") }),
  install: () => ({ flows: [] }),
});

const cli = createAppCli({
  app: "note-app",
  kit: noteApp,
  defaultFolder: "~/Notes",
  start: (opened) =>
    createFlowState({
      kits: [noteApp(opened.settings)],
      dataRoot: opened.dataRoot,
      modelResolver: opened.models(),
    }),
});

await cli.run(process.argv);
```

`start` also serves your pages: the package that owns the command exports `getAssetPath()`, returning a folder with an `index.html`.

With that in place, and the code above in `src/cli.ts`, make the folder and serve it:

```bash
npx tsx src/cli.ts init ~/Notes
npx tsx src/cli.ts start ~/Notes
```

## Entry points

| Import | Holds |
| --- | --- |
| `@flow-state-dev/app/host` | `createAppCli`, `runAppHost`, settings, keys, trust, the admin flow (`appAdmin`) and plugin commands. Server only. |
| `@flow-state-dev/app/kit` | `trustedOnly`, which marks a config field a folder may set only once trusted, and the UI slot helpers. |
| `@flow-state-dev/app/react` | `useAppSettings`, `PluginSettingsPage`, `SettingsStatus`, and the UI slot and plugin components. |

## Docs

- [Run an app from a folder](https://flow-state.dev/docs/build/app-from-a-folder)
- [App kit reference](https://flow-state.dev/docs/reference/app-kit)
- [Plugins](https://flow-state.dev/docs/build/plugins)
