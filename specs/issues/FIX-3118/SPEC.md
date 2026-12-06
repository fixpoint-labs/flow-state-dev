# FIX-3118 · Error Reporter as its own kit, run through the dispatch seam

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **runs a Lab that crashes just after a request fails** | The failure was in the reporter's memory, queued or retrying, so it is never reported. Rows already drafting survive, because the next start re-scans them | The failure's delivery was recorded with the failure. After the restart it reaches the intake once, and its report reaches Inbox |
| **runs a Lab whose tracker is down when a report files** | The filing retries on a five-minute timer in memory, and again at the next start, if the Lab binds the reporter again | The retry is a due time in the store. It fires on time whether the process stayed up or not |
| **builds an app on workforce and wants error reports** | Copies about 200 lines from Shift Manager's host: create the reporter, pass its capture, bind a host that runs and reads as the operator, drain it on shutdown | Lists `errorReporter({ operator, tracker })` beside `workforce(…)`. No host, no capture line, no drain |
| **builds an app on workforce and doesn't want error reports** | Installs the reporter's code with workforce | Doesn't install it. Workforce no longer carries it |
| **stops a Lab while a report run is in flight** | Shift Manager waits up to 10 s for the reporter's own chain, then aborts it | The engine's dispatch drain settles it like any dispatched run. What it still owes is owed at the next start |

The reporter already keeps its report rows in the store. What it keeps in memory is everything between a failure and a row, and the timers between a row and its next run. That is the part a crash takes, and the part every app has to wire by hand.

## The goal, and how we'll know it's met

**An app gets the Error Reporter by installing one kit, and every failure it hands the reporter becomes exactly one report, even when the server is killed between the failure and the report.**

| Is it the right goal? | |
|---|---|
| **The real need** | "A retry the reporter owes is lost on process restart; every Lab wires a host," and "Error Reporter also can be moved out as a kit" (the requester, on [FIX-3118](https://linear.app/fixpoint-labs/issue/FIX-3118)) |
| **Smaller, and rejected** | "The reporter's runs start through the seam instead of `host.run`." Hittable while arrivals still wait in memory, so a crash still loses them, and the app still wires the operator and the reads. Also rejected: "the reporter moves to its own package," with its host left for the app to wire |
| **Bigger, and not this issue's** | Reporting requests a crash marked `interrupted` (FIX-1985): those never failed, so no failure is recorded to deliver. Browser-side failures (FIX-1984) |
| **Not done if** | The suite is green and no leg killed the process · it passes because a start-up scan still restarts owed rows · Shift Manager still builds a reporter host · the kit's app imports anything else of the reporter's · a failure is reported twice after a restart |

```mermaid
flowchart LR
  I["a planted request failure · intake stalled"] --> K["SIGKILL the Lab after the failure is recorded"]
  K --> R["restart on the same store · plant gone"]
  R -->|"one report row for its fingerprint · in Inbox"| P["PASS · goal met"]
  C["control · dispatch without the recorded debt"] -.-> K
  R -.->|"under the control"| F["must FAIL · no report"]
```

The check reads the store's report rows and Inbox after a real kill, not the reporter's state.

| How we verify | |
|---|---|
| **Goal check** | `goals/error-reporter/survives-a-restart/`, new. Drafting stub; no model is graded. Run by the implementer at completion; verdict in the implementation PR. The Lab runs in a child process so it can be killed |
| **Signal** | **K:** after the kill and restart, exactly one report row holds the planted failure, and it reaches Inbox within one sweep interval plus 30 s. **F:** a report approved while the tracker is down is filed exactly once after a restart with the tracker up. **I:** a fixture app whose config lists only `workforce(…)` and `errorReporter(…)`, with no other reporter code, gets a planted failure into Inbox |
| **Input** | A planted request failure, and a planted task that ends errored. Either must pass K. A kill before the intake started, or during the intake run, must pass too |
| **Anti-game** | Don't assert on a debt record or a wake row: both can exist while nothing delivers them. Don't dispose the Lab gracefully in K; a drain is not a crash |
| **Control that must fail** | `GOAL_CONTROL=no-debt` (the sink is dispatched with no recorded debt) must FAIL **K** on *one report row*. Today's `main` must FAIL **K** and **I** |

The existing check, `goals/error-reporter/files-a-reproducible-issue/`, must still pass: it holds dedupe, the cap, redaction, preview, and the task and rescued arrivals.

## What changes

![Today and after, each split into process memory, lost on a restart, and the store, which survives. Today arrivals, owed runs and the hand-wired host live in memory; only report rows are stored. After, owed deliveries and each owed run are stored as due times, and the engine fires them through the dispatch seam as the operator](figures/what-changes.svg)

Read the dashed line in each panel. Today, everything between a failure and a row is above it; after, nothing the reporter owes is.

**How Shift Manager's Lab installs it:**

```diff
- const reporter = createErrorReporter({ worker, operator, tracker, preview, limits, secrets, links, inboxLink, log });
- builtFlows[ERROR_REPORTER_FLOW] = defineErrorReporterFlow({ reporter, installation, harness, cwd, mcpTools });
  createFlowState({
-   kits: [workforce(config), harnesses(config)],
-   flows: [defineErrorReporterIntakeFlow({ reporter })(), …],
-   errorCapture: (event) => reporter.capture(event),
+   kits: [workforce(config), harnesses(config), errorReporter({ operator, tracker, preview, limits, secrets, links, inboxLink, harness })],
  });
- state.dispose = async () => { await drainReporter(reporter, runs); await disposeState(); };
- await reporter.bind(reporterHost(runtime, flows, conversationSessionId, runs.signal));
```

The worker is still hired by its `WORKER.md` (`flow: error-reporter`), as today. The kit fills workforce's `workerFlows` slot with that flow, as `harnesses` does for `coder`.

**Docs:** update `catalog/workforce/error-reporter` (install as a kit, what survives a restart; it stays under Workforce, since it is a workforce worker); update `build/errors-to-sentry` with one section on the error sink beside `errorCapture`; remove the reporter's exports from `reference/workforce` and add its package to the reference; a new `packages/error-reporter/README.md`. No new site page.

```mermaid
flowchart LR
  F["a request fails"] -->|"failure and debt recorded"| S["store"]
  T["a task ends errored · a flow rescues a failure · a user reports"] -->|"debt recorded"| S
  S -->|"due"| W["durability sweeper"]
  W -->|"dispatch as the operator"| N["intake · error sink"]
  N -->|"row written · runs owed as wakes"| S
  W -->|"dispatch as the operator"| R["report · comment · filing retry"]
```

Four arrivals, one door. Each owed thing is a record with a due time, and the engine's sweeper is the only thing that starts the reporter's runs.

## What stays as it is

- The intake's dedupe, the cap and storm reports, redaction, the preview in Inbox, the history, and every report status.
- `autoFileAfterMs`. It is already the preview's suspension timeout, which the durability sweeper expires and continues after a restart ([Settled](DECISIONS.md#settled)).
- The task path's own outbox: a failed task's notice stays owed until the intake holds its report.
- `errorCapture`, for sinks that forward every block error (Sentry). The reporter stops using it.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| Ways to hand a failure on (no mechanism row fits; nearest `dispatch`, `task-notice`): `errorCapture` (engine callback), the reporter's `capture` (in-memory queue), `sendTaskReport` and `reportRescuedFailure` (dispatch to the intake address), `reportProblem` (writes the intake directly) | **Replaces** the second and folds all four reporter arrivals into one error sink. `errorCapture` **left alone**: it forwards, it does not run a flow. Searched `capture`, `report`, `intake`, `onError` across `packages/`. This would be the second engine way to hear a failure, after `errorCapture` |
| Request wakes (`RequestWakes.owe`, `fireWakeThrough`) and the durability sweeper | **Builds on.** Every owed run and retry is a wake; the sweeper fires due ones at start, which replaces `bind()`'s re-scan |
| Host-side starts (`dispatchInternalAs`: wakes, owner runs, routings) | **Extends** with one more caller: the sink, as its declared principal |
| `dispatch-run`: derived child sessions, adopt if one exists | **Builds on.** Replaces `openSession` and the `started` set |
| The row claim (`CLAIM_LEASE_MS`) | **Kept.** Still the one-at-a-time guard across processes |
| The engine's dispatch drain (`dispatchDrainTimeoutMs`) | **Builds on.** Replaces `idle`, `dispose` and Shift Manager's `drainReporter` |
| `ErrorReporterHost` | **Removes** `run` and `openSession`. Its reads (`readSession`, `readSessionState`, `readRequest`, `recentSessions`) become one engine-granted read of the ids the failure names ([Decided](DECISIONS.md#decided-not-asked)) |
| Kits (`defineKit`); `harnesses` in `@flow-state-dev/harness-manager/kit`, requiring workforce | **Builds on** ([D2](DECISIONS.md#d2)) |
| FIX-1983 (no retained spec): the reporter as a Lab-bound object | **Superseded in part:** its runtime binding. Its intake, preview and filing rules are kept |
| FIX-2271: the reporter's messages ride the board's dispatch pass | **Kept.** The task arrival keeps its outbox |
| FIX-3084: move the shutdown drain into workforce | **Superseded:** there is no reporter drain left to move |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| An app's error sink: one internal entry and its principal, declared by a kit ([D1](DECISIONS.md#d1), [D3](DECISIONS.md#d3)) | `errorCapture`; `InternalEntry.service` | `errorCapture` is a callback with no host and no record. `service` runs as the service and fires only the caller's own runs; the reporter's runs are the operator's |
| A delivery debt recorded with the failure | `task-notice` (the row is the outbox); wakes | Composed: the debt is the outbox, a wake is its due time. No new timer |
| A read of the failure's own request and sessions for the sink's run | `ErrorReporterHost` reads; `KitStartedHost` | The host is hand-wired. Widening `KitStartedHost` lets any kit read any session |
| `@flow-state-dev/error-reporter` and its `errorReporter` kit | A workforce subpath | [D2](DECISIONS.md#d2) |

| The debt | |
|---|---|
| **Removes** | `createErrorReporter`'s run machinery (`onChain`, `later`, `started`, `early`, `bind`, `idle`, `dispose`, `INTAKE_RETRY_MS`, `RUN_RETRY_MS`); `ErrorReporterHost`; Shift Manager's `reporterHost`, `drainReporter`, `REPORTER_DRAIN_MS` and its 12 s shutdown tests; three arrival paths into one |
| **Adds** | A second engine way to hear a failure beside `errorCapture`. Permanent by design: one forwards block errors, one owes a flow a delivery. A package. Workforce exposes worker internals on `./internal` |
| **Leaves** | Requests a crash leaves `interrupted` are never reported (FIX-1985). `redact` stays in workforce, used by its GitHub flows |

**Net: down.** Four arrival paths become one, an in-memory runtime and a hand-wired host go, and one engine concept and one package are added.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one kit to install, and a failure survives a kill between the failure and its report. If wrong: we ship a reporter that is durable only when the process stops politely, or one each app still wires.

**[The debt](#whats-already-here-and-the-debt), net down:** four arrival paths become one, the reporter's memory runtime and host go, an error sink and a package are added. If wrong: two engine ways to hear a failure, kept in step forever.

1. **[D1](DECISIONS.md#d1) · A failure reaches the reporter as a debt the engine records with the failure and delivers, not a plain dispatch.** If wrong: an engine contract and a store change for a gap a plain dispatch would have left small.
2. **[D2](DECISIONS.md#d2) · The reporter is its own package, `@flow-state-dev/error-reporter`, installed from its `./kit`, requiring workforce.** If wrong: one more package to release, and workforce internals made public for one consumer.
3. **[D3](DECISIONS.md#d3) · Every run the reporter makes is the operator's, in the operator's organization, started by the engine.** If wrong: one Lab's reports read other users' failed sessions, in one organization.

**Open: none.** D1 is the one to weigh.

Improvement · `core` + `engine` + `workforce` + new `error-reporter` + `shift-manager` · large · no epic
