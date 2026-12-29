---
title: Apps from a folder
type: reference
description: "@flow-state-dev/app: the commands createAppCli gives an app, its options, the .flow-state/ folder, settings, keys and trust, sign-in, restarts, the host exports and the admin flow."
---

# Apps from a folder

`@flow-state-dev/app` serves an app from a folder. [Run an app from a folder](../build/app-from-a-folder.md) builds one. This page is the lookup. Node 22 or later.

| Import | Holds |
| --- | --- |
| `@flow-state-dev/app/host` | The command line, the folder readers and writers, the host, the admin flow. Server only. |
| `@flow-state-dev/app/kit` | What a kit or plugin build imports: `trustedOnly` and the UI slot helpers. |
| `@flow-state-dev/app/react` | The page's components and hooks. Needs `@flow-state-dev/react`, `react` and `react-dom`. |

## Commands

`<app>` is the command's name. A leading `~` in a folder is your home folder.

| Command | What it does |
| --- | --- |
| `<app> init [folder] [--trust]` | Creates `.flow-state/settings.json` and `.gitignore`, then asks to trust the folder. Trusts only on a yes at a terminal, or with `--trust`. With no folder, the same choice `start` makes. |
| `<app> start [folder] [--port n] [--host h] [--no-open] [--dotenv file]` | Serves the app. `--host` defaults to `127.0.0.1`; `--port` to `defaultPort`, else a free port. `--dotenv` repeats. The folder must have been `init`ed. |
| `<app> doctor [folder]` | Reports trust, settings, keys, refused env names and each `readiness` row. Read-only. |
| `<app> hash-password < password` | Prints the hash `<APP>_PASSWORD_HASH` takes. The password is at least 10 characters. |
| `<app> help` | Lists the commands, the app's own included. |

Plugin commands, covered in [Plugins](./plugins.md):

| Command | What it does |
| --- | --- |
| `<app> add <source> [folder] [--scope folder\|user]` | Shows a plugin's files and hash, and enables it on your yes. |
| `<app> pack <plugin-dir> [--out dir]` | Archives a plugin folder. |
| `<app> share <plugin-dir> [--out dir]` | Packs it and prints the ways to add it. |
| `<app> link <plugin-dir> [folder] [--scope folder\|user]` | Loads a plugin from its source folder, in developer mode. |

With no folder named, `start` opens the current folder if it has `.flow-state/settings.json`, else `defaultFolder`. Its banner says which.

| Exit code | When |
| --- | --- |
| `0` | Success. |
| `1` | A failure: an error, a `warn` or `fail` in `doctor`, or a `start` that could not come up. |
| `2` | Bad arguments, or a `start` refused before anything listens (sign-in or network rules). |

`init` and `start` refuse a folder holding `.fsdev/`, or a path listed in `oldLayout`, by name. Nothing reads or moves it.

## createAppCli

```ts title="@flow-state-dev/app/host"
function createAppCli<C extends z.ZodTypeAny>(options: AppCliOptions<C>): AppCli;
// AppCli.run(argv?: readonly string[], io?: AppCliIo): Promise<number>
```

| Option | Type | Meaning |
| --- | --- | --- |
| `app` | `string` | Required. The command's name and its data folder's: lowercase letters, digits, single hyphens. |
| `kit` | `{ kitName, configSchema }` | Required. Its config is the app's settings. A `defineKit` factory fits. |
| `defaultFolder` | `string` | Required. |
| `start` | `(opened) => FlowState \| Promise<FlowState>` | Required. Builds the server. |
| `commands` | `Record<string, AppCommand>` | The app's own commands. A built-in's name (`init`, `start`, `doctor`, `help`, `hash-password`, `add`, `pack`, `share`, `link`) throws. |
| `principals` | `"single" \| "multi"` | Default `"single"`. `"multi"` serves many users from one process: all their model calls use the keys `start` read. |
| `defaultPort` | `number` | The port when `--port` names none. |
| `pages` | `string` | A package or subpath whose `getAssetPath()` returns the built pages, or a directory holding an `index.html`, relative to the command's package. Default: that package. |
| `kits` | `TrustedKit[]` | Other kits whose settings the folder holds, so `init` confirms their `trustedOnly` values. |
| `gitRepository` | `boolean` | `init` makes a trusted folder a git repository when none holds it, and commits its settings. |
| `oldLayout` | `string[]` | Paths to refuse by name. `*` matches one segment. |
| `readiness` | `(workingRoot) => Promise<ReadinessReport[]>` | Rows for `doctor`: `{ label, ready, reason, remedy }`. |
| `notices` | `(workingRoot) => Promise<string[]>` | Lines `init` prints when done and `start` adds to its banner. |
| `pageMeta` | `() => Record<string, string>` | `<meta>` tags on every page. Never a secret. |
| `signInName` | `(workingRoot) => string \| Promise<string>` | The name the sign-in page shows. Default: the app's. |

An `AppCommand` is `{ summary, options?, run(args, io) }`. `options` is parsed with Node's `parseArgs`, an undeclared option exits 2, `args` is `{ values, positionals }`, and `run` resolves with the exit code.

### The opened folder

`start` receives:

| Field | Meaning |
| --- | --- |
| `workingRoot`, `dataRoot` | The folder, and `.flow-state/data/<app>/` inside it. |
| `settings`, `trust` | The kit's parsed settings, and the folder's trust. |
| `keys`, `launchEnv` | What was read for start-up, and the environment before any file was read. |
| `models(options?)` | A model resolver over those keys. |
| `admin({ operator, keys? })` | The [admin flow](#the-admin-flow) over this folder. |
| `uiFills(kits, options?)` | Builds the UI slot fills of those kits and returns `{ kit, adapter }` to pass to `createFlowState`. See [Plugins](./plugins.md). |

### gitRepository

| Case | Result |
| --- | --- |
| A repository already holds the folder, a parent's included | Left alone, nothing committed. |
| No repository, git installed, folder trusted | `git init`, then a commit of `settings.json` and `.gitignore`. |
| No git, and no `.git` at or above the folder | No repository; `start` goes on. |
| No git, but a `.git` at or above the folder | `init` and `start` refuse and write nothing. |
| A `.git` that is not a repository | `init` fails and leaves it untouched. |
| The holding repository is `$HOME` or above | `init` and `start` refuse. |

## The folder

| Path | What it holds |
| --- | --- |
| `.flow-state/settings.json` | Each kit's settings under its name; a plugin's under `plugins.<name>`. |
| `.flow-state/.env` | Keys for every app run from this folder. |
| `.flow-state/data/<app>/` | One app's data. `data/` ignores itself in git. |
| `.flow-state/plugins/` | Plugins installed in the folder. |
| `~/.flow-state/` | Your settings, plugins, workers and `trust.json`. Never keys. |

An app with its own workers or other files may keep more here. The names are exported from `@flow-state-dev/core/flow-state-dir`.

## Settings

A read takes your `~/.flow-state/settings.json`, then the folder's over it, objects merged, and checks the result against the kit's schema. A failure throws `SettingsError`, whose `problems` name each file. On a `"multi"` host the user file is `~/.flow-state/principals/<tenant>/<org>/<user>/settings.json`.

A folder `settings.json` that is a symbolic link is neither read nor written. A linked `.flow-state/` folder, or a linked user file, works.

```ts title="@flow-state-dev/app/host"
function kitSettings(kit: { kitName: string; configSchema }, options?: { key?: string }): {
  read(from: ReadFrom): Promise<Output>;
  readScope(from: ReadFrom, scope: "user" | "folder"): Promise<Input | undefined>;
  write(from: ReadFrom, scope: "user" | "folder", value: Input): Promise<void>;
};
```

`write` replaces that key's value in one file and keeps the rest. It refuses a folder write when the folder is untrusted or the file is a link. `ReadFrom` is `{ workingRoot, trust, principal?, principals? }`, with `trust` from `resolveTrust`.

## Trust

```ts title="@flow-state-dev/app/kit"
function trustedOnly<S extends z.ZodTypeAny>(schema: S): S;
```

Mark a config field the host acts on with authority: a command it runs, an identity, a path it edits.

| State of the folder | Marked fields from the folder | Other settings | `.env` |
| --- | --- | --- | --- |
| Untrusted | Ignored | Read | Not read |
| Trusted | Read | Read | Read |
| Trusted, a marked value changed since | Ignored until `init` confirms | Read | Read |

Trust is bound to the folder's real path and recorded in `~/.flow-state/trust.json`. A clone or a moved folder is asked about again. Only `init` grants it: no settings or key write does.

`resolveTrust(workingRoot, kits)` returns `{ trusted, root, confirmed }`. `grantTrust(workingRoot, kits)` records a grant; call it only after the user confirms. `confirmTrust` is the question `init` asks.

## Keys

Highest first. A name one source sets is not replaced by a later one.

| Source | Condition |
| --- | --- |
| Launch environment | Always. |
| `--dotenv` files | Always; a missing file is an error. |
| `<folder>/.flow-state/.env` | Folder trusted. |

`~/.flow-state/.env` is not read; `start` and `doctor` name it if it holds anything. An app opened on your home folder has no key file.

Some names in the folder's file are skipped and reported, such as proxies, provider base URLs and `NODE_OPTIONS`: see [Names a found file can't set](./environment.md#names-a-found-file-cant-set). The launch environment and `--dotenv` files are not restricted.

| Export | What it does |
| --- | --- |
| `readKeys(from, { dotenv?, walkUp? })` | `{ keys, refused, files, skipped, ignored }`. Does not touch `process.env`. |
| `writeKey(from, "folder", name, value)` | Sets a key, or removes it with `null`. |
| `writeKeys(from, entries, "folder")` | Several keys in one write: all of them or none. |
| `launchEnv()` | The environment as it was when the kit loaded. |

Writes keep the file's other lines and set mode 0600. They refuse the `"user"` scope, an untrusted folder, and a value that would not read back as written.

## Sign-in

`<APP>` is the app name upper-cased with `-` as `_`. All four are read only from the launch environment.

| Variable | Effect |
| --- | --- |
| `<APP>_PASSWORD_HASH` | Turns sign-in on, on any host. Required off loopback. |
| `<APP>_SECURE_COOKIE=1` | HTTPS ends in front; the cookie is marked `Secure`. |
| `<APP>_ALLOW_HTTP=1` | Allows plain HTTP off loopback. |
| `<APP>_TRUST_PROXY=1` | A reverse proxy on the same machine forwards every request. |

Off loopback, one of `_SECURE_COOKIE` or `_ALLOW_HTTP` is required. Behind a proxy that keeps the public `Host` header, a loopback `start` needs `_TRUST_PROXY=1` or answers 403. A flow on the default principal resolver is refused off loopback, sign-in or not.

With sign-in on, pages redirect to `/sign-in`, the API and WebSockets answer 401 without the cookie, and `GET /healthz` is open. `POST /sign-out` signs out. The cookie is named per app folder, lasts seven days and survives a restart the app asks for; stopping the command ends sessions. `signInVariables(app)` and `sessionCookie(app, folder)` give the names.

## Restarts

`start` runs the server as a child and starts a new one when it exits with code 75 (`requestRestart()`, or the admin flow's `restart`). A file change restarts nothing.

A requested restart fails when the new server exits, is stopped by a signal, throws while starting, or isn't ready within two minutes.

| After a failed restart | |
| --- | --- |
| Settings files | Put back as they were after the old server exited. The failed text is kept in the data folder. |
| Plugins | Those on at the last successful start are on again; ones turned on since are off. One whose files changed stays off; one whose files are gone is removed. |
| Folder trust | Trust granted or confirmed by the failed server is undone. Changes made before it started are kept. |
| `.env` and plugin files | Not restored. |
| Then | One more start. If it fails too, the command exits non-zero. |

A `start` you run yourself never rewrites settings; its failure is recorded for the settings page.

## Launching from another program

Start the command with an IPC channel and `FSDEV_LAUNCHER=ipc`. It sends `{ fsdevLauncher: event }`, typed `LauncherEvent`, and stops when the channel closes.

| `event` | Fields |
| --- | --- |
| `ready` | `port`, `url`, `startSecret?` |
| `restarting` | |
| `exited` | `code` |
| `ask` | From `init`: `question`, `said` (the lines before it). Answer `{ fsdevLauncherAnswer: "yes" }`; anything else, or closing the channel, is no. |

## Host exports

The rest of `@flow-state-dev/app/host` is for a command that serves an app without `createAppCli`.

| Export | What it does |
| --- | --- |
| `runAppHost(options)` | Serves a runtime and its pages: `{ port, cwd, runtime, host?, app?, supervise?, signIn?, restarts?, … }`. Resolves `{ url, exited, close() }`. |
| `openAppFolder({ app, kit, workingRoot, principals })`, `resolveFolder` | Open a folder as `start` does. |
| `resolveScopes(where)`, `dataDir(workingRoot, app)` | The settings scope folders; the data folder, created. |
| `requestRestart()` | Exits 75. |
| `folderRepository(folder)`, `repositoryTop`, `workingRepositoryTop`, `dotGitHolder` | The git checks `gitRepository` runs. |

A runtime given to `runAppHost` receives `{ afterRestart, recovering, startSecret? }`.

## The admin flow

`appAdmin({ workingRoot, operator, app?, kit?, dataRoot?, principals?, keys?, restart?, startSecret? })` returns `{ flows, adapter }`; `opened.admin({ operator })` fills in the rest. Pass `flows` among `createFlowState`'s `flows` and `adapter` among its `adapters`. Only `operator` reads or changes anything. On a `"multi"` host, `operator` is `{ userId, orgId, tenantId? }`.

| Flow `app-admin` | |
| --- | --- |
| View `settings` | The app's settings by scope, each plugin with its config schema and saved value, whether a restart is pending, `lastFailure`, `folderSettingsFile`, `folderTrusted`. |
| View `keys` | Each key: set or not, and from where, never its value; plus `keyFile`. |
| Action `saveSettings` | `{ plugin?, scope, value }`. Checked against the plugin's config, or the app's kit. Answers `{ ok, needsInit }`. |
| Action `clearFailure` | Forgets the last failed start. |

`needsInit` is true when a save put a `trustedOnly` value in the folder: it applies once `init` confirms it. `lastFailure` is `{ message, at, rolledBack?, plugins?, retry? }`.

The `app-admin-guarded` flow holds `restart` and the plugin changes. Besides the operator, it needs the start secret `start` puts in the printed address, and it refuses everything on the default principal resolver.

### Saving keys

```text
POST /api/flows/app-admin-keys
content-type: application/json
{ "keys": { "OPENAI_API_KEY": "sk-...", "OLD_KEY": null } }
```

Only the operator may call it. The body takes a model provider's or gateway's key, or one named in the `keys` option of `appAdmin` (or `opened.admin`), at most 4096 bytes each. It writes the folder's `.env`; `scope` may only be `"folder"`. An untrusted folder is refused, naming `<app> init --trust`.

## React

| Export | What it does |
| --- | --- |
| `useAppSettings()` | `{ plugins, app, changed, lastFailure, folderSettingsFile, folderTrusted, failure, refresh, … }`. |
| `PluginSettingsPage({ listed, onSaved? })` | One plugin's form, from its `package.json` → `flowState.config`. |
| `SettingsStatus({ changed, lastFailure, onCleared?, onRestart? })` | The pending-restart and last-failure notice. |
| `signInMeta(app)` | The `<meta>` name a page behind sign-in carries, for showing Sign out. |
| `withStartSecret` | A `fetch` that sends the start secret, for the guarded flow. |

The settings form draws strings, numbers, booleans, enums, nested objects and lists of strings or numbers. Anything else is shown read-only with its `settings.json` key and saved back unchanged.

UI slot components and `PluginManager` are on [Plugins](./plugins.md).
