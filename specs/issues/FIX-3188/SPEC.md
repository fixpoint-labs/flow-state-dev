# FIX-3188 · `teammates serve` uses the app host's sign-in

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **runs Teammates from `install.sh` or the Docker image** | `teammates serve`: Teammates' own gateway on the public port, the server on a second, loopback port | The same command, unit file and variables; one port, and the app host signs callers in |
| **is signed in when a Settings save restarts Teammates** (exit 75) | Stays signed in; the gateway shows "Teammates is starting" until the server is back | Stays signed in; the tab that saved waits and reloads, as it does today. Another tab that loads in the gap gets a connection error ([open 1](DECISIONS.md#open-1)) |
| **opens the page while the server is still starting** (a container just up) | "Teammates is starting", reloading every two seconds | A connection error until the server listens ([open 1](DECISIONS.md#open-1)) |
| **runs `teammates serve --host 127.0.0.1` behind their own HTTPS proxy, with no hash** | Refused, exit 2 | Refused, exit 2: `serve` still means "with a sign-in", on any host |
| **runs a coding task on the server** | The server it starts from has no password hash in its environment | The same, if the host hands the hash over its restart channel ([open 2](DECISIONS.md#open-2)) |
| **maintains Teammates** | A 158-line gateway with its own proxy, header rules and health check, beside the host's sign-in | None. `serve` is a short command over `start` |

## The goal, and how we'll know it's met

**`teammates serve` is the app kit's `start` with its sign-in required, and nothing else:
one port, one sign-in (the host's, from FIX-3198), no gateway, and every install made by
`install.sh` or the Docker image keeps working with no change to its files.**

| Is it the right goal? | |
|---|---|
| **The real need** | "`teammates serve` starts the app through the host with sign-in on: same `TEAMMATES_PASSWORD_HASH`, `/healthz`, starting page and one cookie per app folder", and the gateway deleted (the issue) |
| **Smaller, and rejected** | Delete `serve` and tell operators to run `start --host 0.0.0.0`. Breaks every unit file and the Docker entrypoint, and a loopback bind behind a proxy would start with no sign-in |
| **Bigger, and not this issue's** | The super app's own proxy (the issue); several users per server (FIX-3151 D8); a token for scripts (FIX-3226) |
| **Not done if** | `gateway.ts` or a second listening port is left · `serve` starts on any host without `TEAMMATES_PASSWORD_HASH` · a page, the API or a WebSocket answers without the cookie · a restart signs a person out · the cookie name differs from today's for the same folder · `install.sh`, `docker-entrypoint.sh` or `compose.yaml` needs an edit to keep working |

```mermaid
flowchart LR
  B["the real teammates command · scripted harness"] --> N["serve on 127.0.0.1 · no hash"]
  N -->|"exit 2 · port closed"| P["PASS"]
  B --> S["serve · hash set"]
  S -->|"302 · 401 · WebSocket 401 until signed in"| P
  S -->|"signed in · Settings restart · same cookie answers 200"| P
  S -->|"one listening port in the process tree"| P
  C1["control · serve skips its hash check"] -.->|"must FAIL"| N
  C2["control · the gateway kept in front"] -.->|"must FAIL"| S
```

The check reads the real port and real HTTP answers from outside the process.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/serves-through-the-host-sign-in/` · no model (scripted harness) · run by the implementer at completion · verdict in the implementation PR |
| **Signal** | a: `serve --host 127.0.0.1` with no hash exits 2 naming `teammates hash-password`, and the port refuses a connect. b: hash set, a page redirects to `/sign-in`, `api/flows` and a WebSocket upgrade get 401; signed in, the page has the sign-in meta and `api/flows` answers 200. c: after the admin restart (exit 75) the same cookie answers 200. d: the serving process tree listens on one TCP port; the cookie is `teammates_session_<sha256(folder)[0..12]>`. e: FIX-3169's goal leg f and every case in `serve-command.test.ts` pass |
| **Input** | A temp repository `teammates init --trust` made; a hash of a fixed password; the goal's own home |
| **Anti-game** | Over HTTP from another process, never a module's return; the listening ports read from `/proc/net/tcp` for the process tree, not from the log |
| **Control that must fail** | `GOAL_CONTROL=serve-skips-hash-check` (serve hands to `start` without its check) must FAIL leg a. `GOAL_CONTROL=gateway-kept` (a loopback proxy left in front) must FAIL leg d |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    TS["teammates serve"] --> GW["gateway.ts · public port · sign-in · proxy · starting page"]
    GW --> ST["start on a loopback port · no sign-in"]
    ST --> H1["runAppHost"]
  end
  subgraph after["After"]
    TS2["teammates serve · hash required"] --> ST2["start · the folder · public port"]
    ST2 --> H2["runAppHost · sign-in on the one port"]
  end
```

The gateway and its second port go; `serve` becomes `start` with the hash required.

**What an operator writes:** nothing new. The unit file `install.sh` writes, and the Docker
entrypoint, keep running `teammates serve <folder> --port <port>` with the same four
variables.

```diff
 // packages/teammates/cli/bin.ts, serve's body (shape, not the code)
-const credential = readPasswordHash(startedWith);   // plus plainHttpRefusal, freePort, createGateway
-process.argv = [..., "start", workingRoot, "--port", String(inner), "--host", "127.0.0.1", "--no-open"];
+if (!launchEnv()[HASH_VARIABLE]) throw refused(`${HASH_VARIABLE} isn't set. … teammates hash-password …`);
+process.argv = [..., "start", folder, "--port", port ?? DEFAULT_PORT, "--host", host ?? "0.0.0.0", "--no-open"];
 return cli.run(process.argv);
```

**Docs:** no page under `apps/docs` names `teammates serve`, so none changes. A changeset for
`@flow-state-dev/teammates` tells operators that a restart no longer signs people out and that
the starting page goes (or stays, per [open 1](DECISIONS.md#open-1)). In the implementation PR:
the `sign-in` row of `docs/mechanisms/mechanisms.yaml`, which names `teammates serve` as a caller.

## What stays as it is

- `TEAMMATES_PASSWORD_HASH`, `_SECURE_COOKIE`, `_ALLOW_HTTP`, `_TRUST_PROXY`, read from the
  launch environment only (FIX-3198 D2, FIX-3151 D8).
- `serve`'s flags, defaults (`0.0.0.0`, `$PORT` then 4400, no browser) and exit 2 refusals.
- `GET /healthz` without a cookie, 503 until the server is ready.
- The cookie's name for a folder, so a browser keeps two folders' sessions apart.
- The Settings screen's Sign out, shown only behind the sign-in.
- `install.sh`, `docker-entrypoint.sh`, `compose.yaml` and the Dockerfile's health check.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| [FIX-3198](../FIX-3198/SPEC.md) (merged, build started): the host's sign-in, `<APP>_PASSWORD_HASH`, `hash-password` built in, `loopbackOnly` removed | **Composed.** Built on its implementation PR. Three things it doesn't settle are [open 1–3](DECISIONS.md#open) |
| `packages/teammates/server/gateway.ts` and `test/app-folder/gateway.test.ts` | **Removed** |
| `serve` in `cli/bin.ts`: hash read, plain-HTTP rule, `freePort`, the gateway, a health poll, `TEAMMATES_BEHIND_SIGN_IN` | **Replaced** by a hash-present check and a `start`. The rest is the host's |
| `server/sign-in.ts` (`readPasswordHash`, `makePasswordHash`) | **Removed**, once FIX-3198's kit built-in hashes and the host reads the hash. `HASH_VARIABLE` stays for the check |
| `SIGN_IN_META` (`server/sign-in-ref.ts`), the Settings screen's Sign out | **Kept**; what turns it on is [open 3](DECISIONS.md#open-3) |
| [FIX-3151 D8](../../epics/FIX-3151/DECISIONS.md#d8) and [its amendment](../../epics/FIX-3151/DECISIONS.md#d8-amend) | **Kept**: credential rules. Its "sign-in in front of a loopback server" was amended by FIX-3198; this issue builds it |
| FIX-3169's serve check (goal `teammates-lab/runs-from-its-folder`, leg f) | **Kept**, unchanged |

| Adds | Existing piece considered | Why it doesn't fit, or how composed |
|---|---|---|
| `serve` refuses with no hash on any host | The host's rule: no hash on loopback means no sign-in | Behind a proxy on the same machine, loopback is a network. `serve` keeps its promise in a few lines |
| A goal under `goals/teammates-lab/` | FIX-3198's `goals/app-kit/the-host-signs-callers-in/` | That one uses a test app and imports nothing from Teammates; this one runs the real command and the deploy defaults |

| The debt | |
|---|---|
| **Removes** | `gateway.ts` (158 lines) and its 257-line test; the second port; Teammates' hash reader and plain-HTTP call; FIX-3198's "third sign-in until FIX-3188" |
| **Adds** | One hash-present check in `serve` |
| **Leaves** | The super app's proxy (out of scope). The gap with no page during a start ([open 1](DECISIONS.md#open-1)) |

**Net: down.** A gateway, a port and two copies of the host's rules go; one check comes.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** `serve` is `start` with the
sign-in required, on one port, and installs keep working. If wrong: operators edit unit files,
or a proxied loopback install runs open.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: a second sign-in path
survives in Teammates.

**Open: three,** all things FIX-3198 does not settle. They are named, not decided:

1. **[Open 1](DECISIONS.md#open-1) · The issue asks for "the same starting page"; FIX-3198 decided the host doesn't hold the port.** Recommend: drop the page. If wrong: a second user's reload in a restart gets a connection error.
2. **[Open 2](DECISIONS.md#open-2) · Where the serving process gets the hash.** Recommend: over the restart channel, like the cookie key. If wrong: a coding run reads the hash from the server's environment.
3. **[Open 3](DECISIONS.md#open-3) · The team's name on the sign-in page, and how a page knows it is behind the sign-in.** Recommend: FIX-3198's build gives both to every kit app. If wrong: a generic sign-in page and a missing Sign out.

Open 1 is the one to weigh.

Feature · `teammates` (one package) · small · epic FIX-3151 · blocked by FIX-3198 · builds on its implementation PR
