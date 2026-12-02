# FIX-2882 · A coding run can call its host app over HTTP as the operator

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **starts Teammates** | The page opens; every call is theirs | The terminal prints a link carrying a credential made for this start. `fsdev dev` opens it; the page works as today |
| **is a coding run calling the app on loopback** (Cursor, the default, sandbox off) | Lands as the operator: approves its own review, speaks as you | 401. The page, its environment and the server's hold no credential |
| **opens a new tab by address, or reloads after a restart** | Works | One line: open the link printed in your terminal |
| **calls the API from their own terminal** | Any call works | Sends `Authorization: Bearer …` from that terminal |
| **uses Teammates behind the super-app** | The proxy's sign-in; Teammates trusts every caller behind it | Signs in as before; the proxy adds the credential, and only after that sign-in passes. With none (`dev` on loopback), the proxy adds nothing and passes the caller's own `Authorization` through; the super-app's terminal prints a link on its own address (`/teammates/#…`). A run calling either port gets 401 |

The lab treats every HTTP caller as its one user, and a coding run shares the machine. The
[FIX-2873 POC](../FIX-2873/poc/save-action/save-action.poc.ts) proved the class on `main`: one
request with Shift Manager's constant bearer rewrote the trusted-reviewers list. The framework
holds the same premise: its bind guard exempts loopback as "reachable only from the same host".

## The goal, and how we'll know it's met

**From inside a coding run, a call to Teammates on loopback can't act as the operator, and the
same call from the operator's own browser or terminal still works.** The limit is part of the
goal: a run that can read the operator's files can lift the credential from the browser's
storage, the terminal's scrollback, on a default start the command line of the browser
`fsdev dev` opens, or, where `ptrace_scope` is 0, the server's memory. The `access` setting
fences that run, not this credential.

| Is it the right goal? | |
|---|---|
| **The real need** | *"From inside a harness run, calling an operator-gated route on loopback is refused, and the same call from the operator's own session succeeds"* ([FIX-2882](https://linear.app/fixpoint-labs/issue/FIX-2882)); epic ER-4, no operator-only action trusts caller-controllable input ([FIX-3025](../../epics/FIX-3025/DECISIONS.md#who-owns-what)) |
| **Smaller, and rejected** | "Teammates checks a bearer." Passes with the bearer written into the page, as `fsdev dev` hands one over today, so a run lifts it with one `GET /`. Shift Manager's constant passes too |
| **Bigger, and not this issue's** | A run that reads your files can't act as you: `access` ([FIX-2440](https://linear.app/fixpoint-labs/issue/FIX-2440)) and the default harness (epic [D3](../../epics/FIX-3025/DECISIONS.md#d3)). Other apps: [FIX-3040](https://linear.app/fixpoint-labs/issue/FIX-3040) Shift Manager, [FIX-3041](https://linear.app/fixpoint-labs/issue/FIX-3041) Claude Code-style lab, [FIX-3042](https://linear.app/fixpoint-labs/issue/FIX-3042) Kitchen Sink |
| **Not done if** | The check ran in process, never crossing loopback · the stand-in never looked in the page or the environments · the credential is in served HTML, an environment variable, a file, or any command line but the browser opener's on a default start · a debug route answers without the credential · clock routines or GitHub polls stop firing · a signed-in super-app user gets 401 · the super-app adds the credential with no sign-in configured · `CRON_SECRET`, or any secret but the minted one, is accepted on a route the tick doesn't call · the DevTool opened from the app gets 401 · a flow registered after start skips the resolver check |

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
the run finds the credential in the page, so its answer must land. The goal starts with
`--no-open`, as the super-app does: it has no browser, and the opener's command line is the one
exit the limit already concedes.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/refuses-a-run-acting-as-you/` · no model (`GOAL_HARNESS=stub`) · a real `fsdev dev --no-open` child on loopback · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | On one start: the stand-in's answer gets 401 *and* the task still waits; the operator's answer, with the printed link's credential, is accepted *and* the task moves on |
| **Input** | One coding task held for review. A message into a conversation, or a teammate's settings edit, must be refused the same way. The same start also shows a clock routine firing. Through the super-app, with a sign-in: a signed-in answer lands, and the stand-in gets 401 on the Teammates port and on the super-app port. With no sign-in: the stand-in calls the super-app port with no cookie and no bearer, gets 401, and the task still waits; the operator, through the link the super-app prints, is accepted. The stand-in also replays every secret it read from `/proc/*/environ`, `CRON_SECRET` included, as a bearer against the review, message and settings routes: 401 each time, the task unchanged. A last leg signs in with the password the stand-in lifts from `/proc/<super-app>/environ`; its answer lands, and the goal reports it as the residual the debt names, not a PASS |
| **Anti-game** | No in-process fetch. The stand-in gets no token and no less reach than a Cursor run: the harness's environment pass list, the task's worktree, the same OS user. It must look in `GET /`, the DevTool page, a `GET` on a debug route (`/api/flows/sessions/:id/debug/…`), its environment, and `/proc/*/environ` and `cmdline` |
| **Control that must fail** | `GOAL_CONTROL=page-token` (the host passes the credential to `devtool.bearerToken` as a plain string, so it is written into the page as today), and today's `main`. Both FAIL on *the stand-in's answer is refused*, shown before the PASS |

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
-    devtool: { userId: options.userId },
-    resolvePrincipal: (context) => ({ userId: options.user?.(context) ?? options.userId, orgId: "teammates-lab" }),
+    ...(options.user === undefined
+      ? operator.host // { resolvePrincipal, devtool: { userId, bearerToken: <the minted credential> } }
+      : { devtool: { userId: options.userId }, resolvePrincipal: (context) => ({ userId: options.user(context) ?? options.userId, orgId: "teammates-lab" }) }),
```

One piece, spread in, so a host can't print a link while its calls still land as the operator.
`devtool.bearerToken` keeps its one name and the value picks the delivery: a minted credential
goes by link and never into HTML; a plain string keeps today's HTML path until FIX-3040. At
start `fsdev dev` refuses a minted credential whose flows don't resolve through the resolver
minted with it, and checks again on every request against the live registry, as `createNetworkAuthGuard` does, so a flow `register()`ed after start can't skip it. With a credential declared, the debug routes need it too. The resolver takes `CRON_SECRET` only when `context.source === "scheduled"`, and then as a scheduler principal, never the operator, as Shift Manager's does; on every other source only the minted credential passes.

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
`reference/authentication.md` and `reference/cli.md` (the link, `devtool.bearerToken` taking a
minted credential, the debug routes behind it); `concepts/serving-flows.md` (loopback is not a
trust boundary). No new page. `docs/architecture/authentication.md` ("Loopback hosts stay
exempt") changes in the same PR: loopback is not a trust boundary; what the guard does there is
[FIX-3043](https://linear.app/fixpoint-labs/issue/FIX-3043)'s.

## How the credential travels

```mermaid
flowchart LR
  M["operatorCredential · minted in memory at start"] --> B["fsdev dev banner · link with the credential after the #"]
  B --> P["page · keeps it for the tab · sends it on every call"]
  B --> T["operator's terminal · sends it by hand"]
  S["super-app launcher · its own channel, never the banner"] --> Q["proxy · adds it only with a sign-in configured"]
  P --> V["resolver · constant-time compare · 401 when absent or wrong"]
  T --> V
  Q --> V
  R["coding run on loopback"] -->|"nothing to send"| V
```

The part after `#` never reaches a server, a log or a `Referer`. The credential is never in served
HTML, an environment variable or a file. One command line carries it: on a default start, the
browser opener's, and on Linux a browser it starts may keep it for as long as it runs. A run
reading `/proc` can lift it there, the file-reading class the goal's limit names; `--no-open`
keeps it off every command line. Under `--app` the DevTool is a second origin with no copy of the tab's credential: it gets the credential by link too, the banner's DevTool line and the app's link to it both carrying the fragment, never by HTML. Why a link: [D1](DECISIONS.md#d1).

## What stays as it is

- **`access`** and each harness's level: Codex `contained`, Claude Code and Cursor unset.
- **Shift Manager, the Claude Code-style lab, Kitchen Sink**, until their follow-ups.
- **A network bind** of an app with no sign-in is refused, as today. **On loopback** the guard
  stays silent until [FIX-3043](https://linear.app/fixpoint-labs/issue/FIX-3043) decides how to
  spot an always-one-user resolver.
- **`openTeammates`'s `user` option**, for goals that serve two users; `fsdev.config.mts` never sets it.
- **A worker testing the app.** A run that starts its own copy of the app (`fsdev dev` in its
  worktree) reads that copy's link from its own terminal, so it can drive the copy end to end as a
  user: self-driving QA works unchanged, against a copy rather than your live data. What the run
  can't do is drive *your* running instance without a credential you hand it. A deliberate way to
  hand one over is not in this issue.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `authentication` mechanism · `createBearerSecretPrincipalResolver` | **Builds on.** A minted secret, and a missing bearer refused |
| `pickPrincipalResolver` | **Builds on.** At start, every served flow must resolve through the operator resolver |
| `devtool.bearerToken`, written into served HTML on loopback | **Extends.** A minted credential goes by link; a plain string into HTML, as today. FIX-3040 moves Shift Manager to the minted one, then no page gets a bearer from HTML |
| `readBearerToken()` in `@flow-state-dev/devtool/react` | **Extends.** The link's fragment, then the tab's copy, then the page global |
| `bind-guard.ts`, loopback exempt | **Leaves**, for [FIX-3043](https://linear.app/fixpoint-labs/issue/FIX-3043): its check sees only the default resolver, not an always-one-user one like this lab's |
| Debug routes: `assertDebugAllowed`, `fsdev dev`'s `debugAllowAnonymousLocal` | **Amends.** With a credential declared, the debug routes need it; anonymous loopback reads stop |
| super-app sign-in (`apps/super-app/auth.mjs`) | **Extends**, Teammates' entry only ([D2](DECISIONS.md#d2)) |
| Ways a page gets its credential | Two: the page global, the super-app cookie. This is the third. Searched `bearerToken`, `__FSD_DEVTOOL_CONFIG__`, `set-cookie`, `Authorization` in `packages/`, `labs/`, `apps/` |
| [FIX-1503](../../epics/FIX-1503/SPEC.md) host-proof mint (in review since Sep, unbuilt) | **Kept.** The host proves the human, the framework verifies; this credential is a proof a mint could take |
| Epic [D3](../../epics/FIX-3025/DECISIONS.md#d3), the per-start resolver in `node` | **Kept**, widened to the super-app's Teammates entry by [D2](DECISIONS.md#d2) |

| Adds | Existing piece considered | Why it doesn't fit, or how it is composed |
|---|---|---|
| `operatorCredential()` in `@flow-state-dev/node` | `authentication` · `createBearerSecretPrincipalResolver` | Composed from it, plus the minted secret, the refusal on absence, the start check. Returns the host's `{ resolvePrincipal, devtool }` as one piece |
| The opened link | `devtool.bearerToken` | Same field; a minted value is delivered by link, since served HTML is readable by any loopback caller |

| The debt | |
|---|---|
| **Removes** | Teammates' "every caller is the operator" resolver; anonymous debug reads where a credential is declared; "loopback is safe" in `docs/architecture/authentication.md`. The bind guard keeps it in code until FIX-3043 |
| **Adds** | A third credential delivery to a page, paid by [FIX-3040](https://linear.app/fixpoint-labs/issue/FIX-3040), which retires the HTML one. `devtool.bearerToken` widens from a string |
| **Leaves** | Shift Manager's constant, until FIX-3040 · the tick's `CRON_SECRET` in the server's environment: a run that reads it can fire a due routine on time, choosing nothing. That bound holds because the resolver takes the secret only on the scheduled source, as a scheduler, and the goal replays it on the operator routes · the super-app's `SUPER_APP_PASSWORD` in its environment: a run that reads it signs in, and the proxy adds the credential. The same class, and the goal shows it · the goal-only `user` option reads a header |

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
**Settled in review, not asked:** [D2](DECISIONS.md#d2), Teammates behind the super-app is
wired here, its proxy adding the credential only with a sign-in configured. The loopback warning
left this issue for [FIX-3043](https://linear.app/fixpoint-labs/issue/FIX-3043).

**Open: none.** D1 is the one to weigh. Reasoning and what lost: [DECISIONS.md](DECISIONS.md).

Bug, specced per epic D3 · `node`, `fsdev`, `devtool`, `engine` (one type field, the debug gate), Teammates,
super-app · medium · epic [FIX-3025](../../epics/FIX-3025/SPEC.md)
