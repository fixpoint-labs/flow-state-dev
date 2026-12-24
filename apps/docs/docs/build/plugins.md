---
title: Build and share a plugin
type: tutorial
sidebar_label: Plugins
description: "Give your app a slot, fill it from a plugin folder, pack and add it, then share it, give it dependencies, manage it from a screen and let it draw on a page."
---

# Build and share a plugin

A plugin is a folder that adds to an app without editing the app. Your app leaves openings, called slots, and the files and code in a plugin fill them. You hand a plugin to someone as one archive file or a git repository, and they add it with one command.

A kit is a feature an app installs, and a plugin can carry one of its own. A kit is code, and it runs with your rights on the machine that adds the plugin. Adding shows every file and a hash of the whole folder, and asks first. There is no sandbox, so add plugins from people you trust.

You'll build a support desk with a slot for saved replies, then a `refund-replies` plugin that fills it. Plugins need `@flow-state-dev/app`, the package for an app's host and command line. You also need Node 22 or later:

```bash title="Terminal"
npm install @flow-state-dev/app @flow-state-dev/core @flow-state-dev/engine @flow-state-dev/fsdev zod@^3 tsx
npm pkg set type=module
```

## 1. Give the app a slot

A flow is a part of your backend that clients call, and a block is one step in it. This block answers with a saved reply:

```ts title="src/flows/support/blocks/canned-reply.ts"
import { handler } from "@flow-state-dev/core";
import { z } from "zod";

export function cannedReply(signature: string, replies: Readonly<Record<string, string>>) {
  return handler({
    name: "cannedReply",
    inputSchema: z.object({ topic: z.string() }),
    outputSchema: z.object({ reply: z.string() }),
    execute: (input) => {
      const text = replies[input.topic];
      if (text === undefined) return { reply: `No saved reply for "${input.topic}".` };
      return { reply: `${text}\n\n${signature}` };
    },
  });
}
```

```ts title="src/flows/support/flow.ts"
import { defineFlow } from "@flow-state-dev/core";
import { cannedReply } from "./blocks/canned-reply";

export function supportFlow(signature: string, replies: Readonly<Record<string, string>>) {
  return defineFlow({
    kind: "support",
    actions: { reply: { block: cannedReply(signature, replies) } },
  })();
}
```

The app's kit declares the slot. `files` says which files fill it, and `read` turns one file into entries:

```ts title="src/lib/support-kit.ts"
import { basename } from "node:path";
import { defineKit, slot } from "@flow-state-dev/core";
import { z } from "zod";
import { supportFlow } from "../flows/support/flow";

export const support = defineKit({
  name: "support",
  config: z.object({ signature: z.string().default("The support team") }),
  slots: {
    replies: slot.keyed(z.string(), {
      files: "replies/*.md",
      read: (file) => ({ [basename(file.path, ".md")]: file.text.trim() }),
    }),
  },
  install: ({ config, slots }) => ({ flows: [supportFlow(config.signature, slots.replies)] }),
});
```

Files are read from two folders: `~/.flow-state/`, which is yours, and `.flow-state/` in the folder the app is opened on, once you trust it. Added plugins sit under `plugins/` in either. Collect the app's kit and the plugins' kits in one place:

```ts title="src/lib/support-kits.ts"
import {
  kitSettings,
  pluginKits,
  pluginSettingsKey,
  startSources,
  type FolderTrust,
} from "@flow-state-dev/app/host";
import type { KitInstance } from "@flow-state-dev/core";
import { support } from "./support-kit";

export async function supportKits(workingRoot: string, trust: FolderTrust) {
  const where = { workingRoot, trust };
  const folders = startSources(where);
  const kits: KitInstance[] = [support(await kitSettings(support).read(where))];
  for (const { name, kit } of await pluginKits(folders)) {
    const config =
      kit.configSchema === undefined
        ? undefined
        : await kitSettings(kit as never, { key: pluginSettingsKey(name) }).read(where);
    kits.push(kit(config as Record<string, unknown> | undefined) as KitInstance);
  }
  return { folders, kits };
}
```

TypeScript can't know a plugin kit's config type ahead of time, hence the casts.

```ts title="fsdev.config.ts"
import { resolveTrust } from "@flow-state-dev/app/host";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { supportKits } from "./src/lib/support-kits";

const root = process.cwd();
const { folders, kits } = await supportKits(root, await resolveTrust(root, []));

export default createFlowState({
  kits,
  folders,
  stores: { default: { primary: inMemoryStores() } },
});
```

`createAppCli` gives your app its own command line, with `init`, `start`, `doctor`, `add`, `pack`, `share` and `link` among its commands:

```ts title="src/lib/cli.ts"
import { createAppCli } from "@flow-state-dev/app/host";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { support } from "./support-kit";
import { supportKits } from "./support-kits";

const cli = createAppCli({
  app: "support",
  kit: support,
  defaultFolder: "~/support",
  start: async (opened) => {
    const { folders, kits } = await supportKits(opened.workingRoot, opened.trust);
    return createFlowState({
      kits,
      folders,
      dataRoot: opened.dataRoot,
      stores: { default: { primary: inMemoryStores() } },
    });
  },
});

await cli.run();
```

Trust the folder the app is opened on, then ask for a reply:

```bash title="Terminal"
npx tsx src/lib/cli.ts init . --trust
npx fsdev run support reply --input '{"topic":"refund"}'
```

The result says `No saved reply for "refund".`

## 2. Write the plugin

Make a folder outside the app:

```text
refund-replies/
  package.json
  replies/
    refund.md
```

```json title="refund-replies/package.json"
{
  "name": "refund-replies",
  "version": "1.0.0",
  "description": "Saved replies about refunds.",
  "peerDependencies": { "@flow-state-dev/core": "^0.7.0" },
  "flowState": { "required": ["replies/refund.md"] }
}
```

```md title="refund-replies/replies/refund.md"
Your refund is on its way. It takes up to five working days.
```

The `flowState` key is what makes a `package.json` a plugin. The `@flow-state-dev/core` range says which versions of Flow State it runs on. `required` lists files that some slot in the app has to read, so adding the plugin to the wrong app fails at start instead of doing nothing.

## 3. Pack it and add it

```bash title="Terminal"
npx tsx src/lib/cli.ts pack ../refund-replies --out ../packs
npx tsx src/lib/cli.ts add ../packs/refund-replies-1.0.0.fsd-plugin
```

`pack` writes one `.fsd-plugin` file. `add` lists what's inside and waits for your yes:

```text
refund-replies 1.0.0: 2 files, to <app>/.flow-state/plugins/refund-replies
  package.json
  replies/refund.md
Hash: <hash>
Enable this tree? [y/N]
```

Answer `y`, then run `fsdev run` again. The reply is the plugin's text, signed by `The support team`.

The yes covers that exact hash. If a file in the installed folder changes, the plugin stops loading, the app starts without it, and the install report on stderr says `not enabled` with the reason. Adding a plugin again replaces the old copy.

`add` writes to the folder the app is opened on by default. `--scope user` writes to `~/.flow-state/`, for every folder you open.

## 4. Give the plugin code

Add a `kit/index.ts` that default-exports a kit named after the plugin:

```ts title="refund-replies/kit/index.ts"
import { defineKit } from "@flow-state-dev/core";
import { z } from "zod";

export default defineKit({
  name: "refund-replies",
  config: z.object({ farewell: z.string().default("Thanks for writing in.") }),
  requires: [{ kitName: "support", slots: { replies: "support.replies" } }],
  contributes: ({ config }) => ({
    "support.replies": { goodbye: config.farewell },
  }),
  install: () => ({ flows: [] }),
});
```

A plugin can't import your app's source, so it names the kit it needs and the slot's key, `support.replies`. Pack and add again. `pack` bundles the kit into `kit/bundle.mjs` and writes the config's JSON Schema into `package.json`. `add` never builds or runs the plugin's code.

Settings for a plugin's kit go under `plugins.<name>`:

```json title=".flow-state/settings.json"
{ "plugins": { "refund-replies": { "farewell": "Have a good week." } } }
```

`fsdev run support reply --input '{"topic":"goodbye"}'` answers with your farewell.

## 5. Work on it in place

Packing after each edit gets old. `link` loads the plugin from its source folder, in developer mode. A plugin loads from one folder, so delete the installed copy first:

```bash title="Terminal"
rm -rf .flow-state/plugins/refund-replies
npx tsx src/lib/cli.ts link ../refund-replies
```

`link` shows the files and hash and asks. Change `refund.md` and run the flow: the install report says the plugin is not enabled. Link again to pick up the edit. After changing `kit/index.ts`, run `pack` first, because `link` doesn't build.

Your own `npm install` and tests work in the folder as usual, since `node_modules` and `.git` are left out of the hash. Only a folder you own, and nobody else can write to, can be linked.

## 6. Share it

```bash title="Terminal"
npx tsx src/lib/cli.ts share ../refund-replies --out ../packs
```

`share` packs the plugin and prints the `add` command for the file. If the folder is a git repository with an `origin` that `add` accepts, it prints that command too. It uploads nothing.

For the git route, push the folder as the repository's root with `kit/bundle.mjs` committed. `add` takes `https` and `ssh` addresses and uses your git credential helpers.

## 7. Depend on plugins and libraries

A plugin can need other plugins and npm libraries. `tally`, the plugin used here, isn't published, so read this step without applying it. The two kinds go in different fields:

```json title="refund-replies/package.json"
{
  "name": "refund-replies",
  "version": "1.1.0",
  "peerDependencies": {
    "@flow-state-dev/core": "^0.7.0",
    "tally": "^2.1.0"
  },
  "dependencies": { "marked": "^15.0.0" },
  "flowState": { "required": ["replies/refund.md"] }
}
```

A peer dependency outside `@flow-state-dev/*` is another plugin. Here `tally` stands for one published to npm. You can also write a git address (`git+https://github.com/acme/board.git#v1`) or a folder (`file:../base`), which must already be installed. Your kit imports the other plugin by name and adds it to `requires`:

```ts title="refund-replies/kit/index.ts"
import { defineKit } from "@flow-state-dev/core";
import tally from "tally";
import { z } from "zod";

export default defineKit({
  name: "refund-replies",
  config: z.object({ farewell: z.string().default("Thanks for writing in.") }),
  requires: [{ kitName: "support", slots: { replies: "support.replies" } }, tally],
  contributes: ({ config }) => ({
    "support.replies": { goodbye: config.farewell },
  }),
  install: () => ({ flows: [] }),
});
```

`dependencies` are ordinary libraries, which your kit imports by name. They need a `package-lock.json` beside `package.json`, so run `npm install` in the folder before packing.

`add` then shows one approval for the plugin and everything it pulls in, and lists each library. One yes installs them all, or none.

Libraries' install scripts are off while safe mode is on, which is the default. `add` marks the libraries that have one and asks whether to run them for that plugin. To run them for every plugin, set this in your own settings file:

```json title="~/.flow-state/settings.json"
{ "plugins": { "safeMode": false } }
```

## 8. Manage plugins from a screen

`PluginManager` lists the plugins and lets you upload a pack, turn a plugin off or on, export it or remove it. It needs the app's admin flows on the server:

```ts title="src/lib/serve-support.ts"
import type { OpenedFolder } from "@flow-state-dev/app/host";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { supportKits } from "./support-kits";

export async function serveSupport(opened: OpenedFolder) {
  const { folders, kits } = await supportKits(opened.workingRoot, opened.trust);
  const ui = await opened.uiFills(kits);
  const admin = opened.admin({ operator: "alice" });
  return createFlowState({
    kits: [...kits, ui.kit],
    folders,
    flows: [...admin.flows],
    adapters: [ui.adapter, admin.adapter],
    resolvePrincipal: () => ({ userId: "alice", orgId: "acme" }),
    dataRoot: opened.dataRoot,
    stores: { default: { primary: inMemoryStores() } },
  });
}
```

In `src/lib/cli.ts`, set `start: serveSupport` and `pages: "./dist"`, the folder your page builds into. `operator` is the one user who may change plugins, and `ui` serves what plugins draw, used in the next step. This `resolvePrincipal`, which says who is calling, treats every request as `alice`. That suits an app only you use.

```tsx title="src/app/plugins.tsx"
import { PluginManager, useAppSettings, withStartSecret } from "@flow-state-dev/app/react";
import { FlowProvider } from "@flow-state-dev/react";

const fetcher = withStartSecret();

function Plugins() {
  const settings = useAppSettings();
  return <PluginManager settings={settings} />;
}

export function PluginsPage() {
  return (
    <FlowProvider userId="alice" fetcher={fetcher}>
      <Plugins />
    </FlowProvider>
  );
}
```

The page needs an entry file and an `index.html`:

```tsx title="src/app/main.tsx"
import { createRoot } from "react-dom/client";
import { PluginsPage } from "./plugins";

createRoot(document.getElementById("root")!).render(<PluginsPage />);
```

```html title="src/app/index.html"
<html>
  <head></head>
  <body>
    <div id="root"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
```

```bash title="Terminal"
npm install @flow-state-dev/react react react-dom
npx vite build src/app --outDir ../../dist
npx tsx src/lib/cli.ts start .
```

[Run an app from a folder](./app-from-a-folder.md) covers `start` and its page in full. `start` serves the built page and opens it with a secret in the address, new at each start. `withStartSecret` sends it with admin requests, so open the app from that address.

Nothing changes on a click. Changes collect in one approval, and approved changes apply at the next restart. Pass `onRestart` to let the screen restart the app.

## 9. Draw on a page

A UI slot takes React components. Add one to `support`: put `panels: slot.keyed(uiSlotValue)` in its `slots`, with `uiSlotValue` imported from `@flow-state-dev/app/kit`. The plugin fills it with a file path. Use this kit:

```ts title="refund-replies/kit/index.ts"
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

export default defineKit({
  name: "refund-replies",
  requires: [{ kitName: "support", slots: { panels: "support.panels" } }],
  contributes: () => ({
    "support.panels": {
      "refund-policy": {
        title: "Refund policy",
        entry: join(dirname(fileURLToPath(import.meta.url)), "..", "ui", "refund-panel.tsx"),
      },
    },
  }),
  install: () => ({ flows: [] }),
});
```

```tsx title="refund-replies/ui/refund-panel.tsx"
export default function RefundPanel({ ticketId }: { ticketId: string }) {
  return <p>Refunds for ticket {ticketId} take up to five working days.</p>;
}
```

Your page says where the fills go:

```tsx title="src/app/ticket.tsx"
import { UiSlot } from "@flow-state-dev/app/react";

export function TicketPanels({ ticketId }: { ticketId: string }) {
  return <UiSlot kit="support" slot="panels" props={{ ticketId }} />;
}
```

Render `<TicketPanels ticketId="T-1" />` under `<Plugins />` in `PluginsPage`. Then pack, add, rebuild the page and start the app. The panel appears. Later changes to the plugin need no page rebuild. A component that fails to build, load or render shows its error in its own place, and the rest of the page keeps working.

## Lines for a worker's instructions

In an app with [Workforce](../catalog/workforce/index.md), a worker is an agent briefed by a `WORKER.md` file. It can leave named places for plugins to add a line:

```md title="workforce/teams/support/workers/triage/WORKER.md"
---
description: Sorts incoming tickets.
instructionSlots:
  replies: Replies your plugins add
---

You sort incoming support tickets.
```

A plugin fills one with a file at the same worker's path:

```md title="refund-replies/workforce/teams/support/workers/triage/slots/replies.md"
For refunds, quote the five working days.
```

The worker reads it after its own instructions, under the slot's title, marked `From plugin "refund-replies"`.

## Next

- [Plugins reference](../reference/plugins.md): manifest fields, commands, exports, limits and refusals.
- [Kits and slots](../concepts/kits-and-slots.md): what a kit is and how slots connect them.
