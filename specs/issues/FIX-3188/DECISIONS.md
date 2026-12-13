# FIX-3188 · Decisions

[Spec](SPEC.md) · **Decisions**

The direction is FIX-3198's, approved and merged: sign-in lives in the app host, on the app's one
port. This issue moves Teammates onto it and deletes the gateway. It decides nothing about the
host. Three things this issue needs that FIX-3198 does not settle are below as open questions,
each with a recommendation, for the owner. Everything else is an engineering call, listed under
*Decided, not asked*.

## The tree

```mermaid
flowchart TD
  I["FIX-3188"] --> E1["EM · serve stays · it is start with the hash required"]
  E1 -.->|"rejected · breaks unit files and the entrypoint"| X1["delete serve · start --host 0.0.0.0"]
  I --> E2["EM · the host's rules · Teammates' copies go"]
  I --> O1["open 1 · no starting page · or amend FIX-3198"]
  I --> O2["open 2 · the hash over the restart channel · or in the environment"]
  I --> O3["open 3 · the sign-in page's name and the page's meta from the host"]
```

<a name="open"></a>
## Open

**Owner, 2026-12-13: all three as recommended.** The starting page is dropped (the issue's "Done
when" changed to match); the hash goes over the restart parent's channel; the host takes a
sign-in page name and marks every page when the sign-in is on. FIX-3198 builds strictly to its own
spec, so 2 and 3 are built in this issue, on top of FIX-3198's code.

<a name="open-1"></a>
### Open 1 · The starting page: drop it, as FIX-3198 decided, or reopen FIX-3198 to keep it?

**Plain terms.** Today Teammates' gateway always answers. While the server starts, or restarts
after a Settings save, a person who opens the page sees "Teammates is starting", and it reloads
itself. The issue asks for "the same starting page". FIX-3198, approved, decided that the host
does not hold the port while a restart happens, and dropped "the parent holds the port and shows
a starting page". So after this issue nothing answers in that gap, and the browser shows a
connection error. The person who pressed *Restart now* sees no change: their tab already waits
and reloads by itself.

**The trade-off.** Dropping it costs a second person, or a second tab, a connection error during a
start or a restart. Keeping it means amending an approved spec while its build has started, and
the host gains socket handover between its processes, for every kit app.

**My recommendation: drop it, and change the issue's "Done when" to say so.** The person who
caused the restart is covered, a container's health check reads `/healthz` either way, and a
connection error that ends on reload is an inconvenience, not a broken install.

**What would change my mind.** The gap is longer than "a second or two", which is FIX-3198's
estimate and is not measured for Teammates. The old server stops listening first, then drains its
running work, and the new one builds its team and UI before it listens; with a coding task in
flight that may be longer. A measured gap
of tens of seconds on a real folder, or teams that share one server and save Settings during the
day, would make a page worth its cost.

**What being wrong costs.** Small and reversible: a later issue can add the page to the host for
every kit app without changing this one.

![Open 1: drop the starting page, recommended, beside amending FIX-3198 to hold the port. Decides it: a second person who loads during a restart. Price: a connection error in the gap. Flips if the measured gap is tens of seconds](figures/open-starting-page.svg)

It comes down to a second person loading during a restart: a connection error, or a reopened spec.

<a name="open-2"></a>
### Open 2 · The password hash: hand it to the server over the restart channel, or leave it in the server's environment?

**Plain terms.** Today the server that starts coding tasks does not have the password hash in its
environment: `serve` keeps it in the gateway's process and removes it before it starts the server.
With the sign-in in the host, the server process itself must hold the hash to check a password.
FIX-3198 says the cookie key goes to the server over the restart parent's private channel, never
the environment. It says nothing about the hash. If the hash stays in the environment, a coding
task on the server can read it from the server process, and test it against guesses offline.

**The trade-off.** The channel costs FIX-3198's build a few lines beside the cookie key's. The
environment costs nothing to build, and loses a property today's install has and one of
Teammates' serve tests checks.

**My recommendation: the restart channel, built in FIX-3198's implementation** so every kit app
gets it, and the Teammates test stays as it is. FIX-3151 D8 accepted that a coding task can read
the hash, so this is not a hole; it is keeping today's distance for a few lines.

**What would change my mind.** If coding tasks already run in a sandbox that cannot read other
processes (FIX-3183), the distance buys nothing and the test can go.

**What being wrong costs.** Low. The password rests on scrypt and a 10-character minimum either
way (D8).

![Open 2: the restart channel, recommended, beside the environment. Decides it: what a coding task on the server can read. Price: a few lines in FIX-3198's build. Flips if coding tasks run sandboxed](figures/open-hash-channel.svg)

It comes down to what a coding task on the server can read: nothing new, or the hash.

<a name="open-3"></a>
### Open 3 · The sign-in page and the Sign-out button: does the host give every app both, or does Teammates lose them?

**Plain terms.** Two small things Teammates has that FIX-3198 does not give a kit app. First, the
sign-in page shows the team's name ("Night shift") from the folder's settings; the host's page
has no way to be told a name. Second, the Settings screen shows *Sign out* only when the page sits
behind the sign-in; today `serve` tells the server so with a variable, and the gateway goes.

**The trade-off.** If the host gives both, FIX-3198's build grows by two small options that every
kit app gets. If Teammates does without, its sign-in page says "teammates" and not the team, and
it must work out by itself whether the sign-in is on, which open 2's recommendation makes harder
(the hash is no longer in its environment to look at).

**My recommendation: the host gives both, in FIX-3198's implementation.** An app names its
sign-in page, defaulting to the app's name, and every page carries a meta tag when the sign-in is
on. Any kit app with a sign-in wants a Sign-out button; this is not Teammates-only.

**What would change my mind.** FIX-3198's implementer is past the point where it is cheap. Then
this issue adds both to the kit, on a branch stacked on FIX-3198's.

**What being wrong costs.** Functional, not cosmetic: Teammates loses Sign out, and a page can no
longer tell whether it sits behind the sign-in.

![Open 3: the host gives a name and a meta tag, recommended, beside Teammates doing without. Decides it: Sign out on every kit app. Price: two small host options. Flips if FIX-3198's build can't take them cheaply](figures/open-sign-in-page.svg)

It comes down to Sign out on every kit app: two small host options, or one app working around it.

## Decided, not asked

EM calls, each with what being wrong costs.

- **`teammates serve` stays, and is `start` with the hash required.** It refuses with no
  `TEAMMATES_PASSWORD_HASH` on any host, loopback included: an install behind an HTTPS proxy on
  the same machine binds loopback and is still on a network. Then it hands the folder to `start`
  with its own defaults (`0.0.0.0`, `$PORT` then 4400, no browser), in the same process, as it
  does today. *If wrong:* a loopback install that wanted no password has to use `start`.
- **Everything else is the host's.** Whether the hash reads, the plain-HTTP rule, `_TRUST_PROXY`,
  the cookie name and `/healthz` follow FIX-3198 D2. Teammates' `readPasswordHash`, its
  `plainHttpRefusal` call, `freePort` and the health poll go. *If wrong:* none; one rule is the
  point.
- **`teammates start --host 0.0.0.0` with the hash also serves with a sign-in** (FIX-3198 D1).
  `serve` stays the one the deploy files and the docs name. No deprecation of either.
- **The serve tests keep every behaviour they assert.** Two change shape: "the gateway answers
  first, then the server" becomes "nothing answers until the server is up" (open 1), and the
  hash-in-environment test holds if open 2 goes as recommended. Their messages may change
  wording where the host words a refusal. *If wrong:* a test that reads as a gateway test.
- **The "serving at …, behind a sign-in" line and "Sessions end when this command stops"** are
  printed once `/healthz` on the public port answers, by `serve` or the host's banner; the
  implementer's call. Both stay true: a restart keeps sessions, and stopping the command ends
  them (a new cookie key).
- **`hash-password`** is FIX-3198's kit built-in. If FIX-3198's build leaves Teammates' mount,
  this issue deletes it. `install.sh` and `docker-entrypoint.sh` keep calling
  `teammates hash-password`.
- **The deploy files don't change.** The Dockerfile's health check has a 60-second start period,
  so a refused connect while the server starts does not mark the container unhealthy.
- **The build stacks on FIX-3198's implementation PR,** and merges right after it, so the host's
  sign-in and Teammates' gateway are live together for as short a time as possible (FIX-3198,
  *Decided, not asked*).

## Considered and dropped

| Alternative | Why not |
|---|---|
| Delete `serve`; operators run `start --host 0.0.0.0` | Every unit file and the Docker entrypoint change, and a proxied loopback install would start with no sign-in |
| Keep a small Teammates-only page server for the restart gap | It is the gateway again, a second port in front of the host |
| `serve` passes nothing and relies on the host's rules alone | On loopback with no hash the host starts with no sign-in, behind a proxy that is open |

## Analysis

2026-12-13 · watermark 2026-12-13 · **Not run by a forked analyst.** This dispatch had no
sub-agent tool, so the author ran the `reuse-review` and goal questions on the draft
directly. The coordinator may run `analysis` before the gate.

- **Reuse:** each *Adds* row names what it considered. The hash check is the only new code; the
  goal is new because FIX-3198's goal imports nothing from Teammates by design.
- **Goal:** checked against the issue alone. Its "same starting page" is the one part not met,
  and is open 1, not quietly dropped.
- **Factual base:** no counted facts beyond file and test sizes, read with `wc`. No checker.

## How it got here

- **Draft** — `teammates serve` becomes FIX-3198's `start` with the hash required, and the gateway
  goes. Reading the gateway and the serve tests found three things FIX-3198 left open: the
  starting page, where the server gets the hash, and the sign-in page's name with the Sign-out
  meta. They are open questions for the owner, not decisions here.
