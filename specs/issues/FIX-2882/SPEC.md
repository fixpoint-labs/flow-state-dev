# FIX-2882 · A coding run can call its host app over HTTP as the operator

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **starts Teammates** | The page opens; every call is theirs | The terminal prints a link carrying a credential made for this start. `fsdev dev` opens it; the page works as today |
| **is a coding run calling the app on loopback** (Cursor, the default, sandbox off) | Lands as the operator: approves its own review, speaks as you | 401. The page, its environment and the server's hold no credential |
| **opens a new tab by address, or reloads after a restart** | Works | One line: open the link printed in your terminal |
| **calls the API from their own terminal** | Any call works | Sends `Authorization: Bearer …` from that terminal |
| **uses Teammates behind the super-app** | The proxy's sign-in; Teammates trusts every caller behind it | Signs in as before; the proxy adds the credential. A run calling the Teammates port directly gets 401 |
| **starts an app with no sign-in on loopback** | Silently, as if loopback were safe | As before, plus a warning: any program on this machine can call these flows as any user |

The lab treats every HTTP caller as its one user, and a coding run shares the machine. The
[FIX-2873 POC](../FIX-2873/poc/save-action/save-action.poc.ts) proved the class on `main`: one
request with Shift Manager's constant bearer rewrote the trusted-reviewers list. The framework
holds the same premise: its bind guard exempts loopback as "reachable only from the same host".

## The goal, and how we'll know it's met

**From inside a coding run, a call to Teammates on loopback can't act as the operator, and the
same call from the operator's own browser or terminal still works.** The limit is part of the
goal: a run that can read the operator's files can lift the credential from the browser's
storage or the terminal's scrollback. The `access` setting fences that run, not this credential.

| Is it the right goal? | |
|---|---|
| **The real need** | *"From inside a harness run, calling an operator-gated route on loopback is refused, and the same call from the operator's own session succeeds"* ([FIX-2882](https://linear.app/fixpoint-labs/issue/FIX-2882)); epic ER-4, no operator-only action trusts caller-controllable input ([FIX-3025](../../epics/FIX-3025/DECISIONS.md#who-owns-what)) |
| **Smaller, and rejected** | "Teammates checks a bearer." Passes with the bearer written into the page, as `fsdev dev` hands one over today, so a run lifts it with one `GET /`. Shift Manager's constant passes too |
| **Bigger, and not this issue's** | A run that reads your files can't act as you: `access` ([FIX-2440](https://linear.app/fixpoint-labs/issue/FIX-2440)) and the default harness (epic [D3](../../epics/FIX-3025/DECISIONS.md#d3)). Other apps: [FIX-3040](https://linear.app/fixpoint-labs/issue/FIX-3040) Shift Manager, [FIX-3041](https://linear.app/fixpoint-labs/issue/FIX-3041) Claude Code-style lab, [FIX-3042](https://linear.app/fixpoint-labs/issue/FIX-3042) Kitchen Sink |
| **Not done if** | The check ran in process, never crossing loopback · the stand-in never looked in the page or the environments · the credential is in served HTML, an environment variable, a command line or a file · clock routines or GitHub polls stop firing · a signed-in super-app user gets 401 |

```mermaid
flowchart LR
  L["fsdev dev on a real loopback port · a task held for review"] --> R["stand-in run · the Cursor run's environment · same OS user"]
  R -->|"reads the page, its env, every same-user process"| N["no credential found"]
  N -->|"answers the review on loopback"| X["401 · the task still waits · PASS"]
  O["operator · link from the terminal"] -->|"same answer"| Y["accepted · the task moves on · PASS"]
  C["control · credential written into the page"] -.-> R
  X -.->|"under the control"| F["must FAIL · the run's answer lands"]
```

The check reads the task's state after each call, not the status code alone. Under the control
the run finds the credential in the page, so its answer must land.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/refuses-a-run-acting-as-you/` · no model (`GOAL_HARNESS=stub`) · a real `fsdev dev --no-open` child on loopback · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | On one start: the stand-in's answer gets 401 *and* the task still waits; the operator's answer, with the printed link's credential, is accepted *and* the task moves on |
| **Input** | One coding task held for review. A message into a conversation, or a teammate's settings edit, must be refused the same way. The same start also shows a clock routine firing, and, through the super-app, a signed-in answer landing while the stand-in on the Teammates port gets 401 |
| **Anti-game** | No in-process fetch. The stand-in gets no token and no less reach than a Cursor run: the harness's environment pass list, the task's worktree, the same OS user. It must look in `GET /`, the DevTool page, its environment, and `/proc/*/environ` and `cmdline` |
| **Control that must fail** | `GOAL_CONTROL=page-token` (the host also writes the credential into the page, as `devtool.bearerToken` does), and today's `main`. Both FAIL on *the stand-in's answer is refused*, shown before the PASS |

## What changes

![Two panels. Today: the browser, the terminal and a coding run all reach Teammates on loopback, and every one is the operator. After: the browser opens a link printed in the terminal and sends its credential; the terminal sends it too; the coding run sends nothing and is refused; the page itself carries no credential](figures/what-changes.svg)

Follow the coding run's line: today it ends at "operator", after it ends at 401.

**The lab's host:**

```diff
+import { operatorCredential } from "@flow-state-dev/node";
 …
+  const operator = operatorCredential({ userId: options.userId, orgId: "teammates-lab" });
   return createFlowState({
     …
-    resolvePrincipal: (context) => ({ userId: options.user?.(context) ?? options.userId, orgId: "teammates-lab" }),
-    devtool: { userId: options.userId },
+    resolvePrincipal: options.user === undefined ? operator.resolvePrincipal : twoUserGoalResolver(options),
+    devtool: { userId: options.userId, launchToken: operator.token },
```

**From the operator's terminal:**

```diff
+ Teammates: http://127.0.0.1:4000/#fsd-token=…  (opened; open it again for a new tab)
- curl -X POST http://127.0.0.1:4000/api/flows/…
+ curl -X POST -H "Authorization: Bearer …" http://127.0.0.1:4000/api/flows/…
```

**Docs:** `labs/teammates/README.md` in the implementation PR (a lab README is a private app,
outside the release-docs paths): *Run it* gains the link and the new-tab line; *The host*'s
"every request is the lab's own user" is rewritten; and where it names Cursor as the default,
epic D3's sentence: a sandbox-off run on an untrusted repository can read your files and act as
you. At release, from the changeset: `packages/node/README.md` (`operatorCredential`);
`reference/authentication.md` and `reference/cli.md` (the link, the loopback warning,
`devtool.launchToken`); `concepts/serving-flows.md` (loopback is not safe). No new page.
`docs/architecture/authentication.md` ("Loopback hosts stay exempt") changes in the same PR.

## How the credential travels

```mermaid
flowchart LR
  M["operatorCredential · minted in memory at start"] --> B["fsdev dev banner · link with the credential after the #"]
  B --> P["page · keeps it for the tab · sends it on every call"]
  B --> T["operator's terminal · sends it by hand"]
  S["super-app launcher · hands it over a pipe"] --> Q["proxy · adds it after sign-in"]
  P --> V["resolver · constant-time compare · 401 when absent or wrong"]
  T --> V
  Q --> V
  R["coding run on loopback"] -->|"nothing to send"| V
```

The part after `#` never reaches a server, a log or a `Referer`. The credential is never in served
HTML, an environment variable, a command line or a file. Why a link: [D1](DECISIONS.md#d1).

## What stays as it is

- **`access`** and each harness's level: Codex `contained`, Claude Code and Cursor unset.
- **Shift Manager, the Claude Code-style lab, Kitchen Sink**, until their follow-ups.
- **A network bind** of an app with no sign-in is refused, as today.
- **`openTeammates`'s `user` option**, for goals that serve two users; `fsdev.config.mts` never sets it.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `authentication` mechanism · `createBearerSecretPrincipalResolver` | **Builds on.** A minted secret, and a missing bearer refused |
| `pickPrincipalResolver` | **Builds on.** At start, every served flow must resolve through the operator resolver |
| `devtool.bearerToken`, written into served HTML on loopback | **Leaves alone**; the same premise. FIX-3040 moves Shift Manager off it, then HTML stops carrying a bearer |
| `readBearerToken()` in `@flow-state-dev/devtool/react` | **Extends.** The link's fragment, then the tab's copy, then the page global |
| `bind-guard.ts`, loopback exempt | **Amends.** Loopback runs the same check and warns ([D2](DECISIONS.md#d2)) |
| super-app sign-in (`apps/super-app/auth.mjs`) | **Extends**, Teammates' entry only ([D3](DECISIONS.md#d3)) |
| Ways a page gets its credential | Two: the page global, the super-app cookie. This is the third. Searched `bearerToken`, `__FSD_DEVTOOL_CONFIG__`, `set-cookie`, `Authorization` in `packages/`, `labs/`, `apps/` |
| [FIX-1503](../../epics/FIX-1503/SPEC.md) host-proof mint (in review since Sep, unbuilt) | **Kept.** The host proves the human, the framework verifies; this credential is a proof a mint could take |
| Epic [D3](../../epics/FIX-3025/DECISIONS.md#d3), the per-start resolver in `node` | **Kept**, widened to the super-app's Teammates entry by [D3](DECISIONS.md#d3) |

| Adds | Existing piece considered | Why it doesn't fit, or how it is composed |
|---|---|---|
| `operatorCredential()` in `@flow-state-dev/node` | `authentication` · `createBearerSecretPrincipalResolver` | Composed from it, plus the minted secret, the refusal on absence, the start check |
| `devtool.launchToken` and the opened link | `devtool.bearerToken` | Same block, other delivery: served HTML is readable by any loopback caller |
| The loopback warning | `networkAuthenticationError` | Reused; printed on loopback instead of thrown |

| The debt | |
|---|---|
| **Removes** | Teammates' "every caller is the operator" resolver; the "loopback is safe" premise, in code and in `docs/architecture/authentication.md` |
| **Adds** | A third credential delivery to a page, paid by [FIX-3040](https://linear.app/fixpoint-labs/issue/FIX-3040), which retires the HTML one. `devtool.launchToken`, permanent by design |
| **Leaves** | Shift Manager's constant, until FIX-3040 · the tick's `CRON_SECRET` in the server's environment: a run that reads it can fire a due routine on time, choosing nothing · the goal-only `user` option reads a header |

**Net: up by one mechanism until FIX-3040 lands.** It replaces a trust assumption, and
FIX-3040 removes the HTML path it duplicates.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met):** a run on loopback can't act as you, you
still can, and the file-reading limit is stated. If wrong: an outsider reads "protected" and runs
Cursor on an untrusted repository anyway.

**[The debt](#whats-already-here-and-the-debt), up by one until FIX-3040:** a third credential
delivery, one trust assumption removed. If wrong: the HTML path never goes, and two deliveries
stay in step.

1. **[D1](DECISIONS.md#d1) · The browser gets the credential through a link printed in the
   terminal, which `fsdev dev` opens.** If wrong: every new tab and restart costs a trip to the
   terminal, for a gain a file-reading run erases.
2. **[D2](DECISIONS.md#d2) · On loopback, an app with no sign-in still starts, with a warning.**
   If wrong: an outsider's app serves every program on their machine as any user, and a warning
   was all they got.
3. **[D3](DECISIONS.md#d3) · Teammates behind the super-app is wired in this issue.** If wrong:
   the change reaches `apps/super-app`, which epic D3 kept out.

**Open: none.** D1 is the one to weigh. Reasoning and what lost: [DECISIONS.md](DECISIONS.md).

Bug, specced per epic D3 · `node`, `fsdev`, `devtool`, `engine` (one type field), Teammates,
super-app · medium · epic [FIX-3025](../../epics/FIX-3025/SPEC.md)
