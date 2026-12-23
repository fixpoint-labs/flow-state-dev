# FIX-3316 · Decisions

[Spec](SPEC.md) · **Decisions**

How the run hears GitHub, and who reads as the second member. The epic fixed the host, the input
and the legs.

```mermaid
flowchart TD
  I["FIX-3316"] --> D1["D1 · Teammates' poll"]
  D1 -.->|"a path Teammates doesn't use locally"| X1["webhooks through a tunnel"]
  I --> D2["D2 · a second real user"]
  D2 -.->|"reads the store, not what a member sees"| X2["the test reading the store"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Teammates hears GitHub by its poll, as it ships

| | |
|---|---|
| **Instead of** | GitHub's webhooks, delivered to the host through a public tunnel |
| **Because** | Teammates installs Workforce with `github: { provider, poll: true }`: a person running it locally hears GitHub by polling. The closure should prove the host as people run it. A tunnel adds a secret and a moving part the product doesn't have |
| **Locks in** | The run's waits allow for the poll's interval. Leg b's repeat is a refollow in the recording session, the path a second open really takes: a replayed GitHub delivery never reaches the opener, and the packed host has no webhook verifier by default |

![D1 trade-off: Teammates' poll, chosen, beside webhooks through a tunnel; decided by what the run proves; the price is waits sized to the poll](figures/d1-poll.svg)

It comes down to what the run proves: the host as people run it.

**What would change my mind:** Teammates shipping webhooks as its default delivery.

<a name="d2"></a>
## D2 · A second real user reads the entry through the app

| | |
|---|---|
| **Instead of** | The test reading the entry from the store |
| **Because** | The epic's anti-game is to assert on the entry *as a second principal reads it*. A read from the store passes even when the resource route refuses members, and a write attempted from the store never meets the owner rule |
| **Locks in** | Two principals in the closure host, signed in as Teammates signs in users; the read and the write go through the resource route |

![D2 trade-off: a second real user reading through the app, chosen, beside the test reading the store; decided by what the assertion reads; the price is a second signed-in user to set up](figures/d2-second-user.svg)

It comes down to the assertion: through the store, it reads what no member sees.

**What would change my mind:** Teammates unable to sign in a second user. Then the CLI principal
(`goals/cli-principal`) as the second user, still through the route.

## Decided, not asked

- **One commit.** Every check runs on the same `main` SHA; a fix to a finding means a new run.
- **Every finding is a child of the epic that blocks this issue**, with its leg and its evidence.
- **The seam sweep** walks the epic's coordination seams in order, one line each: held, or a finding.

## Analysis

**2026-12-20 · verdict: right approach.** Run inline by the epic agent over the set. It is the
epic's goal check with the children's, as the closure rule asks.

## How it got here

- **2026-12-20** — drafted in the epic's spec set from the epic's goal check and seeds.
- **2026-12-22** — amended after the first run: leg b asks that a refollow runs no round, not that it starts no
  turn. The flow answers a repeated open with a short *already open* turn; the epic asks only that nothing new opens.
