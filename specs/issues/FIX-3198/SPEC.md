# FIX-3198 · The app host owns sign-in, and `fsdev serve` is a thin command over it

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **runs an app on the kit with `start --host 0.0.0.0`** | Teammates refuses (`loopbackOnly`); another kit app binds, and every caller is its operator | Refused, exit 2, unless the host's sign-in is on ([D1](DECISIONS.md#d1)) |
| **serves an app to others on a network** | Only Teammates, through its own gateway in front of a loopback `start` | Any kit app: set `<APP>_PASSWORD_HASH` and the host signs callers in ([D2](DECISIONS.md#d2)) |
| **is signed in when the app restarts itself** (a Settings save, exit 75) | Stays signed in behind Teammates' gateway only | Stays signed in on every kit app |
| **runs `fsdev serve`** | Its own `serve()` call | The same flags, rule and exit codes, through the app host |
| **maintains the framework** | Two hosts | One, `runAppHost`, for every command that serves |

## The goal, and how we'll know it's met

**Every app on the kit gets one sign-in, from the app host. Off loopback, a kit app needs its
`<APP>_PASSWORD_HASH`, and no resolver of its own gets it around that. `fsdev serve` is the same
host, with no sign-in of its own; its constant-resolver gap is FIX-3043's existing debt.**

| Is it the right goal? | |
|---|---|
| **The real need** | "One sign-in behaviour, in one place, instead of two that drift," and "the app host's sign-in must close this for every app" (the issue) |
| **Smaller, and rejected** | "Every kit app gets `loopbackOnly`." Closes the hole by keeping every app off the network, and the next app that wants a network copies Teammates' gateway |
| **Bigger, and not this issue's** | Teammates on the host, its gateway deleted (FIX-3188); `fsdev serve`'s credential handover (FIX-3076); telling a constant resolver from a real check everywhere else (FIX-3043); several users per server (FIX-3151 D8) |
| **Not done if** | A kit app binds a network with no hash, whatever its resolver · a kit app on the default resolver starts off loopback, even with sign-in on (a constant resolver passes) · a page, the API or a WebSocket answers without the cookie · a restart signs a person out · a folder `.env` sets the hash · `fsdev serve` calls `serve()` itself · `loopbackOnly` is accepted |

```mermaid
flowchart LR
  A["a kit test app · resolver returns one user"] --> N["start --host 0.0.0.0 · no hash"]
  N -->|"exit 2 · port closed"| P["PASS"]
  A --> S["start --host 0.0.0.0 · hash set"]
  S -->|"401 until signed in · operator after · exit 75 keeps the cookie"| P
  E["a kit test app · default resolver"] --> G["start --host 0.0.0.0 · hash set"]
  G -->|"exit 2 · the flow named · port closed"| P
  F["fsdev serve · default resolver"] -->|"exit 3 as today · through runAppHost"| P
  C["control · a custom resolver lets a kit app out"] -.->|"must FAIL"| N
  K["control · the gate skips the guard"] -.->|"must FAIL"| G
```

The check reads the real port and real HTTP answers, not the command's message.

| How we verify | |
|---|---|
| **Goal check** | `goals/app-kit/the-host-signs-callers-in/` · no model · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | a: no hash, `start --host 0.0.0.0` exits 2 and the port refuses a connect. b: hash set, a page redirects to `/sign-in`, the API and a WebSocket get 401; signed in, a flow call runs as the operator, and after exit 75 the cookie still works. c: the guard reads the resolver the app passed. A kit app on the default resolver, hash set, `start --host 0.0.0.0` exits 2, its refusal names the flow as having no authentication configured, and the port refuses a connect; on a constant resolver it binds. `fsdev serve --host 0.0.0.0` on the default resolver exits 3 and binds nothing; with a bearer-secret resolver it binds, and a flow call answers 401 without the token and 200 with it. d: no `loopbackOnly` under `packages/`; `fsdev serve` calls `runAppHost(` and imports nothing from `@flow-state-dev/node` |
| **Input** | Two temp apps on `createAppCli`, one whose resolver returns a fixed user and one left on the default resolver; a temp fsdev config |
| **Anti-game** | The app imports nothing from `@flow-state-dev/teammates`; the sign-in is exercised over HTTP from outside the process |
| **Control that must fail** | `GOAL_CONTROL=resolver-rule-only` (a kit app's `start` takes `serve()`'s rule, so a custom resolver passes) must FAIL leg a. `GOAL_CONTROL=gate-skips-guard` (the host skips `serve()`'s guard while sign-in is on) must FAIL leg c's default-resolver app |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    TS["teammates serve · gateway.ts in front"] --> TL["start on loopback · loopbackOnly"]
    TL --> H1["runAppHost"]
    KA["other kit apps · start"] --> H1
    FS["fsdev serve"] --> SV["serve() directly"]
  end
  subgraph after["After"]
    AS["every kit app · start · sign-in or loopback"] --> H2["runAppHost · sign-in on the one port · the gate verifies the operator"]
    FS2["fsdev serve · no sign-in"] --> H2
  end
```

Two hosts become one, and the sign-in moves from one app's gateway into it.

**What an app and its operator write:**

```diff
 // packages/my-app/cli/bin.ts
 createAppCli({
   app: "my-app", kit: myApp, defaultFolder: "~/MyApp",
-  loopbackOnly: { hint: "To serve others, run: my-app serve" },
   start: (opened) => createFlowState({
     ...,
     resolvePrincipal: () => ({ userId: settings.user }),   // unchanged: answers for the operator the gate verified
   }),
 });

 # the operator, on a server
-my-app start --host 0.0.0.0          # bound with no sign-in, or refused by loopbackOnly
+my-app hash-password < password > hash   # a kit built-in
+MY_APP_PASSWORD_HASH="$(cat hash)" MY_APP_SECURE_COOKIE=1 my-app start --host 0.0.0.0
```

An `fsdev serve` user writes nothing new.

**Docs:** the epic's app-kit story page (FIX-3176's changeset) gains serving to a network: the
four variables and the hash command. `apps/docs/docs/reference/authentication.md`'s
network-guard table gains a kit app's row. `fsdev serve`'s pages need no change. Written at release
by `/release-docs`. In the implementation PR: `docs/architecture/authentication.md` and the
`app-host`, `app-cli` and `sign-in` rows of `docs/mechanisms/mechanisms.yaml`.

```mermaid
flowchart LR
  R["request on the host's port"] --> H{"healthz or sign-in route"}
  H -->|"yes"| O["answered, no cookie needed"]
  H -->|"no"| C{"session cookie valid"}
  C -->|"no"| X["a page goes to sign-in · anything else 401"]
  C -->|"yes"| P["pages · flow API · WebSocket"]
  P --> PR["the app's own resolver · the operator the gate verified"]
```

Every request passes the sign-in first. The host verifies that the caller is the operator; it does
not choose the principal. The app's resolver names the principal, so it must answer from a constant
or from the verified operator, never from the body, the query or a header (BP-031). The
default-resolver guard refuses the one resolver that would take the body, and nothing else checks
the rest.

## What stays as it is

- `createSignIn` (`@flow-state-dev/node/sign-in`) and the super app that uses it.
- FIX-3151 D8's credential rules: a scrypt hash, from the launch environment only; plain HTTP off
  loopback refused unless `_ALLOW_HTTP=1` or `_SECURE_COOKIE=1`.
- Every other caller's network guard: off loopback, refused only on the default resolver (FIX-3043).
- A kit app on loopback with no hash; `fsdev serve`'s flags, defaults and exit codes.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Mechanism rows `app-host` (`runAppHost`), `sign-in` (`createSignIn`), `authentication` (`createBearerSecretPrincipalResolver`) | **Composed**. Searched `createSignIn`, `createServer(`, `serve(`, `resolvePrincipal` across `packages/` and `apps/`: two sign-ins today (the super app's proxy, Teammates' `gateway.ts`); the host's is a third until FIX-3188 |
| `fsdev serve` (`fsdev/src/commands/serve.ts`) calls `@flow-state-dev/node`'s `serve()` | **Replaced** by a `runAppHost` call; flags, rule and exit codes kept |
| `createAppCli({ loopbackOnly })` (#6378, FIX-3169) | **Removed, no alias** (BP-034); its job becomes every kit app's rule ([D1](DECISIONS.md#d1)) |
| Teammates' `hash-password` and `MIN_PASSWORD_LENGTH` (`teammates/cli/bin.ts`, `server/sign-in.ts`) | **Moved** into `createAppCli` as a built-in; Teammates' registration and copy are deleted in the implementation PR |
| [FIX-3151 D8](../../epics/FIX-3151/DECISIONS.md#d8-hash) and [its amendment](../../epics/FIX-3151/DECISIONS.md#d8-amend) | **Amended in part**: the sign-in is on the app's port, not a proxy in front (the owner, FIX-3188's re-scope). Credential rules **kept** |
| [FIX-3165](../../epics/FIX-3165/DECISIONS.md#who-owns-what) ER-5 (one host), ER-3 (`launchEnv`), [D8](../../epics/FIX-3165/DECISIONS.md#d8)/ER-11 (verified identity) | **Kept**; ER-5 completed |
| FIX-3043's open question (a resolver marker, or a probe) | **Left open** ([D1](DECISIONS.md#d1)) |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| Sign-in in `runAppHost` (`signIn`) and `createAppCli` (`<APP>_PASSWORD_HASH`) | `createSignIn`; Teammates' `gateway.ts` | Reuses it; the cookie name moves from the gateway |
| `createSignIn.handle` composed on `serve()`'s pre-route path | `serve()`'s fetch wrapper and `upgrade` handler, where `createNetworkAuthGuard` runs today | Composed on the existing path; whether it is a public `ServeOptions` field is the implementer's |
| The cookie key handed to each restart child | The restart parent's IPC channel | Extends `app-host` |
| `hash-password` built in | Teammates' command; the kit's `commands` mount | Moved; built in, so no app forgets it |

| The debt | |
|---|---|
| **Removes** | `fsdev serve`'s own host; `loopbackOnly`; Teammates' `hash-password` copy. Through FIX-3188, `gateway.ts` |
| **Adds** | A third sign-in until FIX-3188; the implementation lands so that it and Teammates' `gateway.ts` are live together as briefly as possible, with FIX-3188 right after. Two network rules, a kit app's and everyone else's, so a constant resolver still passes under `fsdev serve`. Paid by [FIX-3188](https://linear.app/fixpoint-labs/issue/FIX-3188) and [FIX-3043](https://linear.app/fixpoint-labs/issue/FIX-3043) |
| **Leaves** | The super app's proxy; no answer on the port during a restart's second or two |

**Net: flat, then down.** A second host and a per-app guard go; a second rule comes. FIX-3188
and FIX-3043 take the gateway and the split.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one sign-in, in the host, for
every kit app, and no kit app on a network without it. If wrong: the next app that wants a
network copies Teammates' gateway.

**[The debt](#whats-already-here-and-the-debt), net flat, then down.** If wrong: FIX-3043 never
lands, and `fsdev serve` with a constant resolver stays on the network.

1. **[D1](DECISIONS.md#d1) · Off loopback, a kit app needs the host's sign-in; `fsdev serve` keeps today's rule until FIX-3043.** If wrong: a kit app whose flows check a bearer secret needs a sign-in it doesn't use.
2. **[D2](DECISIONS.md#d2) · Every kit app turns sign-in on with `<APP>_PASSWORD_HASH` in its launch environment.** If wrong: four variable names per app, in operators' unit files, costly to rename.

**Open: none.** D1 is the one to weigh.

Feature · `app` + `node` + `fsdev` + `teammates` (two lines) · medium · epic FIX-3165 · blocks FIX-3188
