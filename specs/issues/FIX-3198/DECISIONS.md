# FIX-3198 · Decisions

[Spec](SPEC.md) · **Decisions**

The owner decided sign-in belongs to the app host, with `fsdev serve` thin over it (the issue;
FIX-3165 ER-5). Three calls go to the owner: a security trade-off, four variable names operators
put in unit files, and how an app gets the caller (open, D3). The rest are engineering calls.

## The tree

```mermaid
flowchart TD
  I["FIX-3198"] --> D1["D1 · off loopback a kit app needs the host's sign-in"]
  D1 -.->|"rejected · a public marker that decides FIX-3043 early"| X1["sign-in or a checksCredential marker, every caller"]
  I --> D2["D2 · APP_PASSWORD_HASH in the launch environment turns sign-in on"]
  D2 -.->|"rejected · every app names its own variables"| X2["an option per app"]
  I --> E1["EM · sign-in in the serving process, on the one port"]
  E1 -.->|"rejected · a second, ungated loopback port"| X3["the gateway, moved into the host"]
  I --> E2["EM · fsdev serve is runAppHost, no sign-in"]
  I --> D3["open · D3 · a resolver factory, recommended, or opened.principal"]
```

<a name="d1"></a>
## D1 · Off loopback, an app on the kit needs the host's sign-in; `fsdev serve` keeps today's rule until FIX-3043

| | |
|---|---|
| **Instead of** | One rule for every caller of the host: off loopback, the host's sign-in or every flow's resolver marked `checksCredential(…)`, a new public export on the engine that an author puts on a resolver they wrote |
| **Because** | The hole the issue names is a kit app: `start --host 0.0.0.0` where every caller is the operator (Teammates' `{ userId: settings.user }`). A kit app has the host's sign-in on offer, so it is held to it with no new term. `fsdev serve` has no sign-in yet (FIX-3076), and its users' session resolvers would break under a marker rule until wrapped. A marker is FIX-3043's open question for every host; exporting one here answers it. No kit app has a resolver that checks a credential (Teammates, the goal apps `note-app` and `undo-app`) |
| **Locks in** | Off loopback, `createAppCli`'s `start` refuses (exit 2, before anything listens) unless `<APP>_PASSWORD_HASH` turns sign-in on ([D2](#d2)), with no override. Every other caller keeps `networkAuthenticationError`'s rule, so a constant resolver under `fsdev serve` binds a network until FIX-3043 |

![D1: kit apps need the host's sign-in, chosen, beside sign-in or a marker for every caller. Decides it: an fsdev serve user who checks a session. Price: a constant resolver under fsdev serve still binds until FIX-3043](figures/d1-network-rule.svg)

It comes down to an `fsdev serve` user who checks a session: unchanged here, or refused until they
wrap it in a marker that FIX-3043 hasn't chosen.

**What would change my mind:** a kit app that needs a network and checks its own credential, a
bearer secret say; then that app needs a way past the sign-in, and FIX-3043's answer is the way.

<a name="d2"></a>
## D2 · Every app on the kit turns sign-in on with `<APP>_PASSWORD_HASH` in its launch environment

| | |
|---|---|
| **Instead of** | An option on `createAppCli` where each app names its own variables |
| **Because** | One rule for every app: an operator of two kit apps sets the same four names, prefixed by the app. Teammates' are today's (`TEAMMATES_PASSWORD_HASH`, `_SECURE_COOKIE`, `_ALLOW_HTTP`, `_TRUST_PROXY`), so its unit files and Docker entrypoint keep working after FIX-3188. Read only from `launchEnv` (FIX-3165 ER-3, FIX-3151 D8): nothing that writes the folder sets them |
| **Locks in** | `<APP>` is the app name upper-cased, `-` as `_`. A valid hash turns sign-in on, on any host; one that doesn't read refuses the start (exit 2). Off loopback, plain HTTP is refused unless `_SECURE_COOKIE=1` or `_ALLOW_HTTP=1`. Public: `runAppHost({ signIn })` and `hashPasswordCommand`; the caller's resolver is [D3](#open-principal). One cookie per app folder, named as the gateway names it |

![D2: four variables named after the app, chosen, beside an option per app. Decides it: the second app an operator serves. Price: renaming an app renames its variables](figures/d2-sign-in-variables.svg)

It comes down to the second app an operator serves: the same four names, and Teammates' unchanged.

**What would change my mind:** an app whose operators already set a password under another name;
then an option naming the variable is worth its cost.

<a name="open-principal"></a>
## Open · D3 · How does an app get the caller from the host's cookie?

**Owner ask** (a public, author-facing API), raised by Cursor's simplify review on #6403.

![Open fork D3: a resolver factory wired by the host, recommended, or opened.principal in every app. Decides it: what an app author learns and writes. Price: apps switch later, when several users sign in](figures/open-principal.svg)

It comes down to what an author learns and writes: nothing, or a method and a line in every app.

- **Plain terms.** With sign-in on, every request that reaches an app carries a cookie the host
  signed. Something has to turn that cookie into "who is calling". Either each app writes it into
  its `start` hook (`resolvePrincipal: opened.principal({ userId })`, a new method on the folder
  the host opens), or `createSignIn` gains a resolver factory beside
  `createBearerSecretPrincipalResolver`, the host wires it when the hash is set, and apps keep the
  constant resolver they have (`() => ({ userId: settings.user })`), which the gate already makes
  safe for one operator.
- **Trade-off.** The wrapper makes every author leave a constant or default resolver on purpose.
  Its cost is a new `OpenedFolder` method every app learns, and a line in every app. The factory
  adds no app-facing vocabulary and changes no app; its cost is that apps stay on their own
  resolver, so when several users sign in to one server every app must switch. Either way the
  default-resolver guard still runs behind the gate (Decided, not asked).
- **My recommendation: the factory.** With one operator, the gate already decides who gets in, and
  the resolver can only answer the operator; a method every app must call buys nothing until
  several users sign in, which is a separate epic.
- **What would change my mind:** several users per server landing within the epic; then the
  explicit wrapper pays for itself now.
- **If wrong:** every app on the kit adds one line later, when per-user sign-in arrives.

## Decided, not asked

EM calls (two-way doors, Jake's standing guidance), each with what being wrong costs.

- **The sign-in runs in the process that serves, on the app's one port, not as a proxy.** As
  Jupyter Server does. No ungated loopback port is left for a local process to call as the
  operator, and the principal is read from the cookie in-process (BP-031). *If wrong:* the
  gateway moves into the host after all.
- **A restart signs no one out; the port is closed while it happens.** The restart parent makes
  the cookie key once and hands it to each child over its IPC channel, never the environment or a
  file (FIX-3151 D8). It does not hold the port: new machinery for a second or two. `serve()`'s
  `/healthz` 503 covers the cold start; FIX-3188's starting page is told. *If wrong:* a Settings
  save shows a connection error for a moment.
- **The sign-in covers every port the host opens** (pages, the flow API, WebSocket upgrades, a
  DevTool port), composing `createSignIn.handle` on `serve()`'s existing pre-route path (its fetch
  wrapper and `upgrade` handler); whether that is a public field is the implementer's. Only
  `GET /healthz` and the sign-in routes are open. *If wrong:* a DevTool port open without it.
- **`fsdev serve` is `runAppHost`** with its defaults (`$HOST` then `0.0.0.0`, `$PORT` then
  `3000`, a committed config, no DevTool, no supervision, `ready()` awaited, exit 3). It passes no
  sign-in: the credential handover is FIX-3076's (#6111). *If wrong:* none; one host is the point.
- **`loopbackOnly` goes with no alias** (BP-034; the EM's comment on this issue), Teammates' use
  with it; the refusal names `<APP>_PASSWORD_HASH`. *If wrong:* Teammates' refusal loses its
  pointer to `serve` until FIX-3188.
- **The hash command is an exported `AppCommand` (`hashPasswordCommand`) an app mounts through
  `commands`**, not a kit command: a kit command's name is reserved (`createAppCli` throws when an
  app mounts it, `BUILT_IN_COMMANDS`), which would force a Teammates change here. Stdin, at least 10
  characters, as Teammates' is. *If wrong:* an app that forgets the mount has no hash command.
- **With the gate on, `serve()`'s default-resolver guard still runs**, under either D3 option.
  Under the factory, the host's resolver replaces the default before the guard reads it, so a
  correctly wired app passes; a kit app still on the default resolver is refused even behind the
  gate, since a signed-in caller could otherwise name any user in the body (BP-031). *If wrong:* a
  one-line fix for an author who meets the refusal.
- **Host sign-in and Teammates' gateway live together as briefly as possible**: FIX-3188 lands
  right after the implementation PR.
- **The variables are not added to `FOLDER_ENV_REFUSED`**: read only from `launchEnv`, a folder
  `.env` that sets them changes nothing, and a unit test proves it.

## Implementer notes

- `createSignIn`'s `signedIn` takes an `IncomingMessage`; a resolver gets a Fetch `Request`, so
  D3's resolver needs a header-based check on the same sign-in.
- `runAppHost`'s banner assumes an app or the DevTool; `fsdev serve` serves neither.

## Considered and dropped

| Alternative | Why not |
|---|---|
| `loopbackOnly` for every app | Keeps every app off the network; the next one copies the gateway |
| The host's sign-in for every caller, `fsdev serve` included | Every bearer-secret deployment would need `--allow-unauthenticated` |
| Only the framework's resolvers count, by an internal brand | A session-checking author must pass "allow unauthenticated"; and it answers FIX-3043 here |
| The parent holds the port and shows a starting page | Socket passing for a gap of a second or two |

## Analysis

2026-12-12 · watermark 2026-12-10 · **Right approach, with changes** (a forked analyst on the
draft, with `reuse-review`).

- **Folded:** the strongest other shape, no marker, became D1; the `serve()` gate and the key
  over IPC became *Adds* rows; the port held mid-restart was dropped.
- **Recorded:** Jupyter Server signs in in-process; LangGraph and Mastra take a registered handler
  as the claim, and none marks a resolver. FIX-3043, FIX-3188 and FIX-3076 are told.
- **Notes:** the operator named twice (moot under D3's factory).
- **Cursor's simplify review (#6403):** the resolver's shape became D3 (owner ask); the gate composes
  on `serve()`'s existing path; the hash command is mounted, not reserved; the overlap with the
  gateway is kept short.

## How it got here

- **Draft** — completes ER-5 by moving `fsdev serve` onto `runAppHost`, and moves sign-in from
  Teammates' gateway into the host on the one port, with a public `checksCredential` marker so one
  network rule covered every caller.
- **Analysis fold** — the marker dropped, because it answered FIX-3043's question early and broke
  `fsdev serve` users whose resolvers check a session: a kit app is held to the host's sign-in, and
  `fsdev serve` keeps today's rule.
