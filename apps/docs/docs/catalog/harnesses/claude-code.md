---
title: Claude Code
type: catalog
description: Run a Claude Code agent as a coding harness for a worker, or as one block in your own flow, with a check for its sign-in and a limit on how far a run reaches.
---

# Claude Code

`@flow-state-dev/claude-code` runs Claude Code as a block. Claude Code already has its own loop, its own tools and its own idea of when a turn is over, so the framework does not drive it step by step. The block starts or resumes a Claude Code run in a directory you choose, sends one prompt, turns what the run says and does into items in the flow's stream, and returns a result, called a handle.

The handle has the same shape for Codex and Cursor, the other coding agents Flow State runs. How a run fits inside its checkout and verdict is on [Coding harnesses](../../concepts/coding-harnesses.md).

## What you get

- Claude Code as a harness a worker can choose, plus a variant that only reads and plans.
- Claude Code as a block you step in your own flow, with a prompt in and a handle out.
- A check that tells you whether Claude Code is signed in, and with what, before a run starts.

## Install it

```sh
pnpm add @flow-state-dev/claude-code @anthropic-ai/claude-agent-sdk
```

The block builds only against the Agent SDK versions [Harness runs](../../reference/harness-runs.md) lists.

## As a harness

`claudeCodeHarness()` is a plain value, not a kit. Put it in the `harnesses` slot of the harness kit with `fill`, which puts values into a slot another kit opened:

```ts title="fsdev.config.ts"
import { claudeCodeHarness, claudeCodeStateRemover } from "@flow-state-dev/claude-code";
import { createFlowState } from "@flow-state-dev/engine";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";

const repo = "/work/acme-shop";

const workspace = localWorkspaceHost({
  root: "./runs",
  remotes: { allow: [] },
  localRepositories: [repo],
  source: () => ({ kind: "repo", repo }),
  onRemoved: [claudeCodeStateRemover()],
});

export default createFlowState({
  kits: [
    workforce({ agent: { model: "openai/gpt-6-luna" } }),
    harnesses({ workspace }),
  ],
  fill: {
    [harnesses.slots.harnesses]: [claudeCodeHarness(), claudeCodeHarness({ plan: true })],
  },
});
```

`workspace` is where runs get their checkouts. When the host removes a checkout, `claudeCodeStateRemover()` deletes the transcript folder Claude Code kept for it, when every transcript in the folder ran in that checkout.

A worker names a harness by its id, `claude-code`:

```md title="workforce/teams/desk/workers/coder/WORKER.md"
---
description: Changes the code in the shop's repository, through Claude Code.
flow: coder
harness: claude-code
---

Do what the task describes. Keep the change small.
```

A `claude-code` run may use `Read`, `Write`, `Edit` and `Bash`, and edits are approved without asking. `extraAllowedTools` adds to that list, for example `["Skill", "Grep", "Glob"]`. Naming `Grep` and `Glob` skips their path prompts, for paths outside the working directory too, and `disableSkillShellExecution: true` keeps shell snippets in skill files from running. The run loads the checkout's `CLAUDE.md` and `.claude/settings.json` and no other settings file, and hooks do not run. It starts with only the environment variables Claude Code needs. `extraEnv` sets more on every run, such as the GitHub account from `gitHubAccountEnv(account)` in `@flow-state-dev/core/harness`.

`claudeCodeHarness({ plan: true })` is a second value with the id `claude-code-plan`, for a worker that reads and plans and changes nothing. Its runs are always `read-only`, the narrowest of the levels below.

A run uses the model its task or session picked. With none picked, Claude Code uses its own default.

Slots it opens: none. Slots it fills: `harnesses`. The harness kit's `readiness` view has a row for each value.

## How far a run reaches

With nothing else set, a run has no sandbox: the checkout is where the agent is pointed, and it can run shell commands as the server's user. An access level changes that. Claude Code supports all three, and each is enforced by its tool and sandbox settings.

| Level | What the run gets |
| --- | --- |
| `read-only` | `Read`, `Grep` and `Glob` only, never asking. No MCP servers, and nothing loaded from the checkout: no `CLAUDE.md`, no settings. |
| `contained` | Claude Code's sandbox on the working directory. Shell commands write only there, a file tool's write outside it is refused, and the tools that move a run to another worktree are off. No settings file is loaded. A machine that cannot sandbox fails the run. |
| `full` | No sandbox. |

A workspace host sets the level for its checkouts: add `access: "contained"` to `localWorkspaceHost` above. `claudeCodeHarness({ access })` narrows every run of that value and never widens what the host set. A level wins over `sandbox`, `settingSources`, `allowedTools` and `permissionMode` where it sets them.

`contained` limits where a run writes. It is not a secrets boundary: what the run can read is up to Claude Code.

## Which credential it needs

A run needs an `ANTHROPIC_API_KEY`, a `CLAUDE_CODE_OAUTH_TOKEN`, or a sign-in made with `claude`. Claude Code takes a key over a sign-in when it finds both. On a server that holds a key for its own model calls and a sign-in for coding, the `FSD_CLAUDE_CODE_AUTH` variable decides whether the key reaches Claude Code:

| Value | The key |
| --- | --- |
| `api-key` (default) | Passed when set |
| `prefer-login` | Held back when Claude Code finds a sign-in without it, so runs use the sign-in. Checked once per server process: restart after signing in with `claude`. |
| `login-only` | Never passed. A run with no sign-in fails to sign in. |

Any other value throws. The setting applies to runs, the readiness check and the model list alike. To change what an unset variable means, pass `defaultAuth`, as in `claudeCodeHarness({ defaultAuth: "prefer-login" })`.

As a harness, the check is already done. Before each task, a harness that is not ready fails the task at once, with the reason and what to run, such as "Sign in with `claude`, or set ANTHROPIC_API_KEY". A ready row in the harness kit's [`readiness` view](../../reference/kits.md#readiness) carries `credential`, `"api-key"` or `"login"`.

As a step, ask Claude Code itself with `probeClaudeCodeAccount`:

```ts title="src/lib/check-claude-code.ts"
import { harnessEnv } from "@flow-state-dev/core/harness";
import { CLAUDE_CODE_PASS, probeClaudeCodeAccount } from "@flow-state-dev/claude-code";

export async function assertClaudeCodeCanRun(): Promise<void> {
  const env = harnessEnv({ pass: CLAUDE_CODE_PASS });
  const account = await probeClaudeCodeAccount({ env });
  if (account.status !== "account") {
    throw new Error(`Claude Code can't run: ${account.reason}`);
  }
}
```

The probe spends no model turn and never throws. Pass the `env` the run will get. It reports where a credential would come from, not that it works: a key that is set but rejected reads `account`. `listClaudeCodeModels({ env })` asks the same way for the models Claude Code offers.

## As a step

The block is `claudeCodeAgent`. Its input is `{ prompt }` and optional `attachments`, so you set the directory and session as options, and a model that holds the block as a tool cannot choose them.

```ts title="src/flows/tidy/blocks/tidy-imports.ts"
import { claudeCodeAgent } from "@flow-state-dev/claude-code";

export const tidyImports = claudeCodeAgent({
  cwd: () => "/work/acme-shop",
  settingSources: ["project"], // the repo's settings, not the server user's
  access: () => "contained",
});
```

Left out, `settingSources` loads every settings file Claude Code finds, the server user's included. Hooks are off either way; a repository's hooks run only with `settings: { disableAllHooks: false }`. `access` is called once per run.

The run starts with the `CLAUDE_CODE_PASS` variables and no other server variable. That list covers `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN`. An app that signs in another way passes its own list:

```ts title="src/lib/claude-code-env.ts"
import { CLAUDE_CODE_PASS } from "@flow-state-dev/claude-code";
import { harnessEnv } from "@flow-state-dev/core/harness";

// Pass as `env` to claudeCodeAgent. These two names are for a gateway.
export const gatewayEnv = () =>
  harnessEnv({ pass: [...CLAUDE_CODE_PASS, "ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN"] });
```

Bedrock needs `CLAUDE_CODE_USE_BEDROCK` and its `AWS_*` names, Vertex `CLAUDE_CODE_USE_VERTEX`, its `GOOGLE_*` names and `CLOUD_ML_REGION`, and a sign-in stored outside `HOME` needs `CLAUDE_CONFIG_DIR`.

```ts title="src/flows/tidy/flow.ts"
import { defineFlow, sequencer } from "@flow-state-dev/core";
import { z } from "zod";
import { tidyImports } from "./blocks/tidy-imports";

const tidy = sequencer({ name: "tidy", inputSchema: z.object({ prompt: z.string() }) })
  .step(tidyImports);

export default defineFlow({
  kind: "tidy",
  actions: { tidy },
});
```

Call the `tidy` action with `{ prompt: "Tidy the imports in src/." }`. The handle adds `resultSubtype` and `toolsObserved`, which are Claude Code's own, to the [shared fields](../../reference/harness-runs.md#the-result-handle). Its `usage.inputTokens` is the whole prompt, cache reads and writes included.

A run that fails or hits its turn or budget limit returns a handle, not an exception. `outcome` is `finished`, `stopped-at-limit` or `failed`, and a limited or failed run has `status: "errored"` and an `error` item. A run you cancel throws `ClaudeCodeAgentAbortedError` and returns no handle.

## Continuing a session

**On a task board, you do nothing.** A retry, an answered question, a message a user types into the running task, or a review's request for changes continues the same coding session. If Claude Code can't find that session, the next run starts a fresh one, with the brief, the question and the answer in its prompt.

**In your own flow, the flow session does it.** By default the block saves Claude Code's session id in the flow session's state as `sdkSessionId`, and the next request in that flow session continues the same Claude Code conversation. A conversation Claude Code doesn't have throws a `ClaudeCodeAgentRunError` marked `harnessFailure: "unknown-conversation"`.

To keep the id somewhere else, set `detached: true` and pass `resume` and `onSession`. `onSession` is called as soon as Claude Code names the session, so the id is yours even if the run is cancelled and returns no handle.

## What it emits while it works

Claude Code's stream becomes items in the flow's stream as the run goes:

| Claude Code does | You see |
| --- | --- |
| Writes text | A `message` item, streamed token by token |
| Thinks | A `reasoning` item. An `onActivity` function passed to the block is called with `{ kind: "thinking" }`, without the text. |
| Calls a tool | A `tool_output` item. While it runs, a transient status: a `Bash` call's description, otherwise `Using <tool>…` |
| Starts a sub-agent | A `container` item |
| Fails | An `error` item |
| Starts, retries an API call, compacts its context | A transient status such as "Starting Claude Code..." |

When the run ends, a kept status says `Claude Code agent run completed in ...` or `... errored (<reason>).`

File operations and pull requests are not items. A harness run records the files its file tools touched (`observed-file-ops`, never their contents), Claude Code's to-do list (`observed-plan`) and the pull requests it opened (`observed-pull-requests`) as resources on the session that ran. Read them the way [Resources](../../concepts/resources.md) shows.

## Approving tools

A harness run asks nothing unless you turn approvals on. To have Claude Code ask before a call, build the worker yourself with `harnessManager({ approveTools: true })` from `@flow-state-dev/harness-manager`, in place of the one the `harnesses` kit sets up. A call to a tool the harness does not pre-allow then shows as an approval, such as "Allow WebFetch?", in the user's Inbox, the list of things waiting on a user. A pre-allowed call never asks. Approvals need durable execution. [Harness runs](../../reference/harness-runs.md) covers `onToolApproval` and what each answer does to the turn.

## Next

- [Coding harnesses](../../concepts/coding-harnesses.md): the checkout, the verdict and the supervised run this plugs into.
- [Harnesses](./index.md): the kit that opens the slot and serves the `readiness` view.
- [Harness runs](../../reference/harness-runs.md): the handle's fields, every option, emitted items, usage and errors.
- [Codex](./codex.md) and [Cursor](./cursor.md): the other two agents, which fill the same slot.
