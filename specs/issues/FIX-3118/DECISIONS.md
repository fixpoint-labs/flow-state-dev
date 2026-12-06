# FIX-3118 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3118"] --> D1["D1 · a failure is a recorded debt<br/>the engine delivers"]
  D1 -.->|"rejected"| X1["a plain dispatch<br/>a crash mid-hand-off still loses it"]
  I --> D2["D2 · its own package<br/>installed from its kit"]
  D2 -.->|"rejected"| X2["a workforce subpath<br/>every workforce app still ships it"]
  I --> D3["D3 · every run is the operator's<br/>started by the engine"]
  D3 -.->|"rejected"| X3["the sender's identity<br/>nothing can start the operator's preview"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A failure reaches the reporter as a debt the engine records with the failure and delivers through the dispatch seam

| | |
|---|---|
| **Instead of** | A plain dispatch of the intake when a request fails: the seam starts it, and nothing records that it was owed |
| **Because** | The failures a crash takes are exactly the ones in the hand-off. A plain dispatch moves the gap from the reporter's memory to the dispatched run's: a run cut off is left `interrupted`, and nothing re-runs it ([dispatched-work → What a stopped process leaves behind](../../../docs/architecture/dispatched-work.md#what-a-stopped-process-leaves-behind-and-what-recovers-it)). Tenet 5: the invariant lives at one convergence point, the debt, not in each arrival |
| **Locks in** | An engine contract every app can use: one error sink per app, a kit's internal entry plus the principal it runs as. A delivery stays owed until the intake holds it, so an intake that keeps failing is retried until the debt's age limit (`maxDebtAgeMs`, 24 h) settles it as undeliverable and logs it |

![D1: a recorded debt the engine delivers, chosen, beside a plain dispatch with no record. Decides it: a crash in the hand-off. Price: an engine change. A process that stays up is a tie](figures/d1-recorded-debt.svg)

It comes down to a crash in the hand-off: a plain dispatch loses that failure, exactly as today.

**What would change my mind:** the debt can only be recorded with the failure through a new
field every store adapter must index. Then a plain dispatch ships, and the crash gap is named
in the debt table with an issue.

<a name="d2"></a>
## D2 · The reporter is its own package, `@flow-state-dev/error-reporter`, installed as `errorReporter(…)` from its `./kit`, requiring workforce

| | |
|---|---|
| **Instead of** | A workforce subpath, `@flow-state-dev/workforce/error-reporter` |
| **Because** | An app on workforce that doesn't want error reports shouldn't ship them, and workforce's root stops exporting about 30 reporter names. `harnesses` set the shape: its own package, a `./kit` subpath, `requires: [workforce]`. Tenet 2: the framework's packages stay what they say they are |
| **Locks in** | A published package name and the kit name `errorReporter`, to version and document. It still needs workforce: the reporter is a worker, with a `WORKER.md`, an agent turn, standing rules and an Inbox door, so the premise that it needs "less than all of workforce" holds for what an app installs, not for what it imports. Workforce never imports the package: its arrivals address the sink by name, and a Lab without the kit refuses them `flow-not-found`, as today |

![D2: its own package, chosen, beside a workforce subpath. Decides it: an app that doesn't want it. Price: workforce exposes worker internals. Needing workforce is a tie](figures/d2-own-package.svg)

It comes down to an app that doesn't want it: as a subpath, it still installs it.

**What would change my mind:** no app on workforce goes without the reporter, now or planned.
Then a subpath gives the same install for one fewer package.

<a name="d3"></a>
## D3 · Every run the reporter makes is the operator's, in the operator's organization, started by the engine

| | |
|---|---|
| **Instead of** | Running each arrival as the person whose request failed, as the task and rescued paths do today |
| **Because** | The preview waits in the operator's Inbox and files as them, and a run starts only as its own sender (BP-031). Only a host-side start can begin the operator's run, and the operator is trusted kit config, like a static schedule's principal, never a request's input. Every report lands in one organization's reports |
| **Locks in** | One operator per app, named in the kit's config. A report run reads failed requests and sessions of other users, held to the ids its failure names. Reports from every organization in an app land in the operator's |

![D3: the operator's, every run, chosen, beside the person whose request failed. Decides it: starting the operator's preview. Gain: reports in one place. Price: the run reads other users' failed sessions](figures/d3-runs-as-operator.svg)

It comes down to the operator's preview: a run started as the sender can't start it.

**What would change my mind:** an app where reports must stay inside each customer's
organization. Then each organization names its own operator, and D3 becomes a setting.

## Decided, not asked

- **The convergence point is the sink's delivery debt.** Every writer goes through it: the
  engine's final failure, `sendTaskReport` (a task that ended errored; its notice outbox stays
  the task's own), `reportRescuedFailure`, `reportProblem` (a user's report), and
  `sendLegacyReports` for old `reportOwed:` markers. None writes the intake directly. The
  intake's existing dedupe by occurrence is what makes a second delivery count once.
- **Every owed run is a wake in its report's session**, owned by the operator: the report
  run, a counted comment, and a filing the tracker refused (its due time is today's five
  minutes). The row claim stays the cross-process guard. The durability sweeper fires due
  wakes when a process starts, which replaces `bind()`'s re-scan.
- **The engine starts the sink like a wake or an owner run** (`dispatchInternalAs`), in the
  operator's intake session, with the delivery's origin stamped server-side. The occurrence's
  ids come from the recorded failure, never from a caller's payload.
- **The read half of `ErrorReporterHost` survives as one engine-granted read**: the request
  and sessions the delivered failure names, for the sink's runs only. `recentSessions` moves
  to the reporting user's own request, which may read its own sessions. `readHistory` reads
  the reports without starting an operator run.
- **Shutdown is the engine's dispatch drain.** `drainReporter`, its windows and Shift
  Manager's three shutdown tests that wait them out go; what a cut-off run owed stays owed.
- **Pre-1.0, no aliases (BP-034):** `createErrorReporter`, `ErrorReporterHost`,
  `defineErrorReporterFlow`'s `reporter` option and `openLab`'s current `errorReporter` shape
  are removed by name. Stored report rows keep their shape; nothing migrates.
- **The implementation PR adds a mechanisms row** (`error-sink`) and a glossary entry for
  *error sink*, and edits the `workforce` and `kit` rows.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep `errorCapture`; the kit's callback dispatches | The callback has no host, so the app wires one again: today's shape |
| A scheduled pass, as the operator, that lists owed rows and failed requests | Polls every app on a cron for the rare failure; reading other users' requests from a block needs the same grant D3 already scopes, and adds a minute's latency |
| Mark the intake `service: { provider }` | A service route runs as the service and fires only the caller's own runs; the operator's runs are someone else's |
| Widen `KitStartedHost` with session and request reads | Any kit would read any session. The grant belongs to the one run that was handed the failure |
| Split a workforce-free reporter core from the worker | No app wants reports without the worker that drafts them; it would be a second package for no consumer |

## Settled

- **`autoFileAfterMs` survives a restart already** — **CONFIRMED** by reading the code, no
  POC: the preview is a `user_input` suspension with `timeoutMs`; the durability sweeper sets
  it `expired` (`enforceSuspensionExpiry`) and continues the turn (`continuesAtExpiry` holds
  for a user suspension, `owesRedrive`), and the flow files on `SuspensionRejectedError.expired`.
- **A drafting report already survives a restart** — **CONFIRMED** by reading `bind()` and
  leg 6 of `files-a-reproducible-issue`. The loss is before the row (arrivals) and between
  rows (timers), which narrowed the people table.
- **How the debt is recorded with the failure** — not settled; no POC was built. The
  implementer proves it first (D1's *what would change my mind*), within BP-033: owed
  deliveries are read by a filter at the store, never by listing failed requests.

## Analysis

2026-12-06 · watermark 2026-12-06 (issue filed) · **Right approach, scope widened once.**
Run by the author, not a fresh analyst; a fresh pass is owed at review.

1. **Reuse** — wakes, host-side starts, derived sessions, the dispatch drain and kits are
   reused; the error sink, the debt and the scoped read are new. See
   [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — the transactional outbox: the record that changes state also records what
   is owed. The task notice already does this here.
3. **Other shapes** — a schedule, a service entry, a wider kit host; in *Considered and dropped*.
4. **New factors** — FIX-3084 is superseded; FIX-2874 (kits as loosely coupled units) agrees.
5. **Necessity** — earns its place: the hand-off loss is real, and one Lab's host is copied by every other.
6. **Ergonomics** — one kit line replaces a host and three hooks.
7. **Concerns** — D1's debt record is unproven; named in *Settled*.

## How it got here

- **Draft** — framed as a reporter runtime that keeps its debts in memory; moved every debt
  into the store as wakes and an engine-recorded delivery, started through the dispatch seam
  as the operator; packaged as a kit beside `harnesses`. The kit move joined the scope before
  drafting, at the requester's ask.

**Open: none.**
