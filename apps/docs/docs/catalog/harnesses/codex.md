---
title: Codex
type: catalog
description: Run OpenAI's Codex agent as a coding harness for a worker, or as one block in your own flow, inside a sandbox built for each run.
---

# Codex

`@flow-state-dev/codex` runs OpenAI's Codex agent as a block. Codex already has its own loop and its own tools, so the framework does not drive it step by step. The block starts Codex in a directory you choose, sends one prompt, mirrors what the run says and does into the item stream, and returns a result, called a handle.

The handle has the same shape for Claude Code and Cursor, the other coding agents Flow State runs. How a harness fits into a coding task is on [Coding harnesses](../../concepts/coding-harnesses.md).

## What you get

- Codex as one of the harnesses a worker can name, so a worker moves onto it by changing one line.
- Codex as a block you step in your own flow, with a prompt in and a handle out.
- A sandbox built for each run: it writes its own checkout and can commit and push from it.
- A conversation you can pick up again, even after a run was cancelled or crashed.
- A check that tells you whether Codex is signed in before a run starts.

## Install it

```sh
pnpm add @flow-state-dev/codex @openai/codex-sdk@0.164.0
```

The SDK brings the `codex` program, and the block refuses any other SDK version. Codex also needs a sign-in and a git repository. The [Harness runs reference](../../reference/harness-runs.md) has the version rule, the sign-in sources and the repository override.

## As a harness

`codexHarness()` is a plain value, not a kit. Put it in the `harnesses` slot of the harness kit with `fill`, which puts values into a slot another kit opened:

```ts title="fsdev.config.ts"
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { codexHarness } from "@flow-state-dev/codex";
import { createFlowState } from "@flow-state-dev/engine";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";

const appRoot = dirname(fileURLToPath(import.meta.url));

const workspace = localRepoWorkspaceHost({ root: "./runs", repo: "/work/acme-shop" });

export default createFlowState({
  folders: { scopes: [{ path: appRoot, scope: "folder" }], trusted: (root) => root === appRoot },
  kits: [
    workforce({ agent: { model: "openai/gpt-6-luna" } }),
    harnesses({ workspace }),
  ],
  fill: { [harnesses.slots.harnesses]: [codexHarness()] },
});
```

`workspace` is where runs get their checkouts; [Coding harnesses](../../concepts/coding-harnesses.md) explains it. A worker names the harness by its id, `codex`:

```md title="workforce/teams/desk/workers/coder-codex/WORKER.md"
---
description: Changes the code in the shop's repository, through Codex.
flow: coder
harness: codex
---

Do what the task describes. Keep the change small.
```

The kit supplies the directory, the conversation to resume and the progress feed. A run starts with only the environment variables Codex needs, so a server secret not on that list is left out. `extraEnv` sets more on every run, such as the [GitHub account](../../concepts/coding-harnesses.md#whose-name-is-on-the-commits) from `gitHubAccountEnv(account)` in `@flow-state-dev/core/harness`. That list limits what the run starts with, not what it can read.

A run uses the model its task names. With none named, it uses the one you give, as in `codexHarness({ model: "gpt-6-luna" })`, or else Codex's default. A task can name a reasoning effort too, `{ id, params: { effort: "high" } }`, and Codex's model list says which efforts each model takes. Set a default with the `effort` option. `codexHarness({ recordPlan: true })` writes Codex's to-do list into the run's plan record, `observed-plan`, whenever Codex updates the list. Read it through the kit's `recordedWork` view, covered in [Harness runs](../../reference/harness-runs.md#what-a-run-records).

To move a worker off Codex, change its `harness:` line. A worker that names a harness nobody filled is refused when the app starts; the [Kits reference](../../reference/kits.md) says what the error names.

Slots it opens: none. Slots it fills: `harnesses`, with the id `codex`. It serves no view of its own. The harness kit's `readiness` view has a row for it.

## What a run can write

Each harness run works under a Codex permission profile built for that run. It can read everything. It can write its checkout, `/tmp`, `$TMPDIR`, any directories you list under `additionalDirectories` in the `thread` option, and the parts of the repository's git directory its own branch needs. Network is on; `thread: { networkAccessEnabled: false }` turns it off. Setting `thread: { sandboxMode }` uses that Codex sandbox mode in place of the profile.

So a run can commit, fetch and push in its checkout. Some git commands fail, because the run cannot write the rest of the repository:

- `git stash`
- deleting a branch
- creating a branch outside its own branch's prefix (`shop/` for `shop/fix-rounding`)
- recording an upstream with `git push -u`. The push itself works.

An access level, set by the workspace host with `localRepoWorkspaceHost({ access })`, replaces the profile with that level's sandbox:

| Level | What the run gets |
| --- | --- |
| `read-only` | Codex's `read-only` sandbox, with no network and no prompts |
| `contained` | A profile that writes the checkout and its git directories, and not `/tmp`, `$TMPDIR` or those `additionalDirectories`. Network goes through Codex's proxy to `github.com`, `*.github.com` and the `GH_HOST` host only. |
| `full` | `danger-full-access` |

`codexHarness({ access })` narrows every run of the value and never widens what the host set. `contained` is not a secrets boundary: the run reads everything. Outside `contained`, network is on or off, with no list of hosts.

## Which credential it needs

Codex signs in with a `CODEX_API_KEY`, a key saved with `codex login --with-api-key`, or a ChatGPT sign-in made with `codex login`.

Before each coding task the harness kit's readiness check runs. If Codex cannot run, the task fails at once with the reason and the remedy (run `codex login`, or set `CODEX_API_KEY`), and it never falls back to another agent. An app on a machine that was never signed in starts anyway, and the `readiness` row reads not ready. A ready row in the harness kit's [`readiness` view](../../reference/kits.md#readiness) carries `credential`: `"api-key"` for either kind of key, `"login"` for a ChatGPT sign-in. `probeCodexAccount` reports where the account came from as `source`. The check looks for where a credential would come from, so a key Codex later rejects reads as ready.

## As a step

The same agent is also a block you step in your own flow:

```ts title="src/flows/tidy/blocks/tidy-imports.ts"
import { codexAgent } from "@flow-state-dev/codex";

export const tidyImports = codexAgent({
  cwd: () => "/work/acme-shop",
  thread: { sandboxMode: "workspace-write", approvalPolicy: "never" },
});
// Step it in a flow with { prompt: "Tidy the imports in src/." }
```

The input is the prompt, plus optional `attachments`; the directory, the conversation, the model and the effort are configuration, so a model that calls the block as a tool cannot set them. `cwd` points Codex at a directory without fencing it in; `sandboxMode` is the fence. `writableDirectories` adds directories that depend on the run, and `access: () => "contained"` gives the block one of the levels above. The [Harness runs reference](../../reference/harness-runs.md) lists the options, including `model`, `client`, `runConfig` and the Codex options in `thread: { ... }`.

A run Codex itself fails returns a handle with `status: "errored"` and Codex's message on `failureMessage`, and does not throw. A run stopped by a deadline throws and returns no handle. Token counts are on the handle's `usage`, with Codex's own counters on `codexUsage`.

If you write your own `resolveCodexClient(ctx, config)`, pass `config` through: it carries the Codex config the run's sandbox is built from. Return `createDefaultResolveCodexClient(options)(ctx, config)`. A harness run, or a run at `contained`, whose client dropped `config` is refused before it starts.

To let a model call Codex as a tool, add `createCodexAgentMixin({ cwd })` to a generator's `uses`. It takes the same options.

Started directly, Codex gets the server's whole environment, secrets included, unless you set `client.env`. `codexHarness()` limits it for you; the reference shows how to limit it yourself.

## Continuing a conversation

The handle's `sessionId` is the id Codex gives the conversation. You write `resume` and `onSession`. `resume` returns the stored id, or `null` to start a fresh conversation. `onSession` receives the id as soon as Codex names the conversation:

```ts title="src/flows/tidy/blocks/tidy-imports.ts"
import { codexAgent } from "@flow-state-dev/codex";

// A Map stands in for your own storage. Keyed by flow session, so two sessions never share a conversation.
const saved = new Map<string, string>();

export const tidyImports = codexAgent({
  cwd: () => "/work/acme-shop",
  resume: (ctx) => saved.get(ctx.session.identity.id) ?? null,
  onSession: (id, ctx) => {
    saved.set(ctx.session.identity.id, id);
  },
});
```

The package stores nothing, so the id lives wherever your app puts it. `onSession` fires before any of the run's output is handled, so a run that is cancelled or crashed after Codex named its conversation can be resumed. The next run must use the same `CODEX_HOME`.

An id Codex does not recognise makes the run throw and leaves your stored id alone. The [Harness runs reference](../../reference/harness-runs.md) shows how to detect that failure.

On a task board, the harness kit writes both for you.

## Next

- [Coding harnesses](../../concepts/coding-harnesses.md): the checkout and verdict a run sits inside.
- [Harnesses](./index.md): the kit that opens the slot.
- [Harness runs](../../reference/harness-runs.md): the handle's fields, options, emitted items and errors.
