---
title: Run an app from a folder
type: tutorial
description: "Give a Flow State app its own command: init, start and doctor over a .flow-state/ folder that holds its settings, keys and data, with folder trust, a password for a network and a settings page."
---

# Run an app from a folder

Some apps are installed and run by the user, on their own machine or a small server: a notes tool, a coding assistant, a team dashboard. Each needs somewhere to keep settings, API keys and data, and a command to start it.

`@flow-state-dev/app` provides both. The app lives in a folder, everything it reads sits in that folder's `.flow-state/`, and `createAppCli` gives it `init`, `start` and `doctor`. This page builds one, a notes app whose single action summarizes a note.

## What you will build

A command that opens `~/Notes`, serves a flow and a page on `http://localhost:4500`, and takes its model from `~/Notes/.flow-state/settings.json`. You need Node 22 or later and an OpenAI key.

```bash
npm install @flow-state-dev/app @flow-state-dev/core @flow-state-dev/engine zod@^3 @ai-sdk/openai tsx
```

## 1. Write the app

An app's settings are the `config` of one kit. A [kit](../reference/kits.md) is a feature an app installs: it has a name, a config schema, and flows.

```ts title="src/flows/notes/blocks/summarize.ts"
import { generator } from "@flow-state-dev/core";
import { z } from "zod";

export function summarize(model: string) {
  return generator({
    name: "summarize",
    model,
    prompt: "Summarize the note in one sentence.",
    inputSchema: z.object({ note: z.string() }),
    user: (input) => input.note,
    itemVisibility: { client: true, history: true },
  });
}
```

```ts title="src/flows/notes/flow.ts"
import { defineFlow } from "@flow-state-dev/core";
import { summarize } from "./blocks/summarize";

export function notesFlow(model: string) {
  return defineFlow({
    kind: "notes",
    actions: { summarize: { block: summarize(model) } },
  })();
}
```

```ts title="src/kit.ts"
import { trustedOnly } from "@flow-state-dev/app/kit";
import { defineKit } from "@flow-state-dev/core";
import { z } from "zod";
import { notesFlow } from "./flows/notes/flow";

export const noteApp = defineKit({
  name: "note-app",
  config: z.object({
    model: z.string().default("openai/gpt-6-luna"),
    user: trustedOnly(z.string()).default("me"),
  }),
  install: ({ config }) => ({ flows: [notesFlow(config.model)] }),
});
```

`trustedOnly` marks a setting the app acts on with authority, such as who the user is or a command it runs. A folder can set it only once you trust the folder.

The command comes next. `start` receives the opened folder and returns the server.

```ts title="src/cli.ts"
import { createAppCli } from "@flow-state-dev/app/host";
import { createFlowState } from "@flow-state-dev/engine";
import { noteApp } from "./kit";

const cli = createAppCli({
  app: "note-app",
  kit: noteApp,
  defaultFolder: "~/Notes",
  defaultPort: 4500,
  start: (opened) => {
    const operator = opened.settings.user;
    const admin = opened.admin({ operator });
    return createFlowState({
      kits: [noteApp(opened.settings)],
      flows: [...admin.flows],
      adapters: [admin.adapter],
      dataRoot: opened.dataRoot,
      modelResolver: opened.models(),
      resolvePrincipal: () => ({ userId: operator, orgId: "home" }),
      devtool: { userId: operator },
    });
  },
});

await cli.run(process.argv);
```

`opened.settings` is your schema's output. `opened.admin` adds the flows a settings page reads and saves through, open only to `operator`. `resolvePrincipal` says who each request is, and here it is always the operator.

With no `stores` option the app keeps sessions in memory and loses them on restart. [Stores](../reference/stores.md) has the durable ones.

`start` also serves your pages. Your package exports a `getAssetPath()` function naming the folder that holds them.

```ts title="src/pages.ts"
import { fileURLToPath } from "node:url";

export function getAssetPath() {
  return fileURLToPath(new URL("../public", import.meta.url));
}
```

```json title="package.json"
{
  "name": "note-app",
  "type": "module",
  "exports": { ".": "./src/pages.ts" }
}
```

Put a `public/index.html` containing `<head></head><body><h1>Notes</h1></body>` beside them.

## 2. Make the folder

```bash
npx tsx src/cli.ts init ~/Notes
```

`init` asks `Trust this folder? Its settings, keys and commands will be used? [y/N]`. Answer `y`. Without a terminal, pass `--trust`, or the folder stays untrusted. The folder holds:

| Path in `~/Notes/.flow-state/` | What it is |
| --- | --- |
| `settings.json` | Your app's settings, under `"note-app"`. Commit it. |
| `.gitignore` | Keeps `.env` out of git. |
| `.env` | API keys. You add it in the next step. |
| `data/` | One data folder per app, never committed. Appears on first start. |

A second folder, `~/.flow-state/`, is yours rather than any app folder's. It holds your own `settings.json`, your plugins, and `trust.json`, the record of the folders you trust. It holds no keys.

## 3. Add a key and start

```bash
echo "OPENAI_API_KEY=sk-..." >> ~/Notes/.flow-state/.env
npx tsx src/cli.ts start ~/Notes
```

The terminal shows the address, the folder it opened, the flows (`app-admin`, `app-admin-guarded`, `notes`) and the data folder, and a browser opens on your page. The address carries a secret, new each time you run `start`, that restarts and plugin changes need, so open the one that was printed.

Run the action from another terminal:

```bash
curl -N -X POST http://localhost:4500/api/flows/notes/demo/actions/summarize \
  -H 'content-type: application/json' -H 'accept: text/event-stream' \
  -d '{"input":{"note":"Ship is Friday. Sam owns the release notes."}}'
```

The reply streams back.

Keys come from three places, and the first that sets a name wins: the environment you launched from, files passed with `--dotenv`, then the folder's `.flow-state/.env`. The folder's file is read only if the folder is trusted, and it cannot set a proxy, a provider base URL, or anything that changes what a child process loads or runs, such as `NODE_OPTIONS`. Set those in your shell. Every app run from one folder shares its keys.

With no folder named, `start` opens the current folder if it has `.flow-state/settings.json`, and `~/Notes` otherwise.

## 4. Check a folder with doctor

```bash
npx tsx src/cli.ts doctor ~/Notes
```

```text
Folder: /home/sam/Notes  (named)
ok    Trust          trusted
ok    Settings       settings.json reads
ok    Keys           1 env file read
```

`doctor` changes nothing. It exits 1 when a line says `warn` or `fail`. An untrusted folder shows as `off`, which is not a failure.

## 5. Change a setting

Edit the folder's settings:

```json title=".flow-state/settings.json"
{
  "note-app": { "model": "openai/gpt-6-luna", "user": "sam" }
}
```

Your own `~/.flow-state/settings.json` is read first and the folder's file over it. `model` applies at the next start. `user` is `trustedOnly` and has changed since you trusted the folder, so it does not. `doctor` says so:

```text
warn  Trust          trusted, but values only a trusted folder may set changed since
                     Confirm them: note-app init
```

`npx tsx src/cli.ts init ~/Notes` shows `note-app.user = "sam"` and asks again. Until you confirm, the app uses your own setting or the default. A cloned repository gets the same treatment: its commands and identity settings do nothing until you say yes, and its `.env` is not read.

## 6. Add a settings page

Replace the placeholder page with React. Install `@flow-state-dev/react`, `react` and `react-dom`, then:

```tsx title="src/app/Settings.tsx"
import { PluginSettingsPage, SettingsStatus, useAppSettings } from "@flow-state-dev/app/react";

export function Settings() {
  const settings = useAppSettings();
  return (
    <main>
      <SettingsStatus changed={settings.changed} lastFailure={settings.lastFailure} onCleared={settings.refresh} />
      {settings.failure && <p role="alert">{settings.failure}</p>}
      {settings.plugins?.map((plugin) => (
        <PluginSettingsPage key={`${plugin.scope}/${plugin.name}`} listed={plugin} onSaved={settings.refresh} />
      ))}
    </main>
  );
}
```

```tsx title="src/app/main.tsx"
import { FlowProvider } from "@flow-state-dev/react";
import { createRoot } from "react-dom/client";
import { Settings } from "./Settings";

createRoot(document.getElementById("root")!).render(
  <FlowProvider userId="me">
    <Settings />
  </FlowProvider>,
);
```

`userId` matches the default `user` setting. If you confirmed `sam` in step 5, use `"sam"`.

Add `src/app/index.html` with a `<head>`, a `<div id="root">` and a module script for `main.tsx`, and build it into `public/` with your bundler, for example `npx vite build src/app --outDir ../../public`. Restart `start`, then edit `settings.json` again and reload. The page says the settings changed since the server started.

Each [plugin](./plugins.md) you add gets a form here, drawn from the `flowState.config` JSON Schema in its `package.json`. The page never loads the plugin's code. A plugin in an untrusted folder is listed with no fields.

## 7. Serve it to a network

`start` listens on loopback. To listen anywhere else it needs a password:

```bash
npx tsx src/cli.ts hash-password
# type a password of at least 10 characters, then Enter; it prints a hash

export NOTE_APP_PASSWORD_HASH='scrypt:...'
NOTE_APP_SECURE_COOKIE=1 npx tsx src/cli.ts start ~/Notes --host 0.0.0.0
```

The banner says `Sign-in: on.` A browser is sent to `/sign-in`, and the API answers 401 without the session cookie. `GET /healthz` stays open.

The variable names come from the app name, upper-cased with `-` as `_`, and are read only from the environment you start from. Without a hash, `--host 0.0.0.0` exits 2 before anything listens. Plain HTTP is refused too: use `_SECURE_COOKIE=1` with HTTPS in front, or `NOTE_APP_ALLOW_HTTP=1` on a network you trust.

The password proves who may come in. Your `resolvePrincipal` names the user, so return a constant or the operator, never a value from the request. The framework's default resolver, which takes the caller's word for it, is refused off loopback.

A running app can also restart itself to apply saved settings. If the new server fails to start, the command puts the settings files back and tries once more; see [Restarts](../reference/app-kit.md#restarts).

## Next

- [Apps from a folder](../reference/app-kit.md): every command, option and export.
- [Plugins](./plugins.md): what a plugin is and how to add one.
- [Stores](../reference/stores.md): keep sessions across restarts.
