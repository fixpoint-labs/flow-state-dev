# FIX-3259 · A credential-free demo that runs one delegated task end to end

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **tries Teammates for the first time, with no model key** | `teammates start` opens, and every line they send fails at the model call | `teammates demo` opens a sample team. Chief of Staff asks Researcher for facts, Researcher answers, Writer drafts as a task, all in seconds |
| **has keys and a signed-in `gh` on their machine** | n/a | The demo reads none of them. No model, coding agent or GitHub call is made ([D3](DECISIONS.md#d3)) |
| **sends a line the demo has no script for** | n/a | Gets one fixed answer that says this is a demo and points at the suggested lines. Nothing pretends to think |
| **reloads the page mid-demo** | n/a | The same conversation, its messages and its finished task are there. They live in the sample folder's store until the command exits |
| **records the landing page, or writes a browser test** | Needs a key and a live model, so every run differs | Runs the same journey on the same server, the same way every time |

A first-time user can't see the product work before they get a model key, and the landing page has
no repeatable recording. The parts to fix both already exist, as test support.

## The goal, and how we'll know it's met

**From a prepared checkout, with no provider credential and no coding-agent login, a person
starts the demo, asks Chief of Staff to gather facts, watches Researcher answer, asks for a short
draft that Writer delivers as a task, reloads, and sees all of it again, in under five minutes.**

| Is it the right goal? | |
|---|---|
| **The real need** | The issue: "a scripted demo with no model key or coding-agent login lets a first-time user see the product work. The same run can back browser tests and the landing-page recording." 0.x priorities: "landing page demonstrates a real Teammates workflow" and "separate onboarding paths" |
| **Smaller, and rejected** | "The UI fixture plays the journey." The screen tests' stand-in server already can. It proves the screen, not the product: no store, no messages, no task board, no reload from disk |
| **Bigger, and not this issue's** | A hosted sandbox anyone opens from the landing page with nothing installed. A demo that switches to a real model when a key is there. Both are later onboarding work |
| **Not done if** | The journey passes only on the stand-in server · a line of the answer was written into the script instead of read by a real tool · the demo reads a key or `gh`'s token when the machine has one · nothing on screen says the answers are scripted · the user's own folder or store is touched |

```mermaid
flowchart LR
  I["a sample folder · its launch date drawn per run"] --> S["the demo server · scripted model and coder"]
  S --> B["a browser · ask facts · ask a draft · reload"]
  B -->|"Researcher's answer and Writer's draft carry the drawn date · both shown again after reload · under 5 min"| P["PASS · goal met"]
  C["control · no script · the real resolver with no key"] -.-> S
  B -.->|"under the control"| F["must FAIL · no answer carries the date"]
```

The check reads what the browser shows. The date is drawn per run and written only into the
sample's README, so only a real tool read can put it on screen.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-first-time-user-runs-the-demo/` · no model (scripted) · a real browser · run by the implementer at completion and in CI · verdict in the implementation PR |
| **Signal** | `1` Chief of Staff's conversation shows Researcher's answer with the drawn date. `2` Researcher's own conversation shows the message and its answer. `3` one task for Writer ends *Done*, and its draft with the date reaches Chief of Staff. `4` after a reload, all of it is shown again. `5` a *Demo* label is on screen. `6` the real `teammates demo` command, from a prepared checkout, reaches step 1 in under five minutes |
| **Input** | The sample folder the demo makes, with its README's launch date drawn per run. A different date, or a different product name, must pass too |
| **Anti-game** | Read the browser, never the server's state or the script. The script states no fact; the check fails if the date isn't the drawn one |
| **Control that must fail** | `GOAL_CONTROL=no-script`: the same server on the real resolver with no key. Signals `1`, `2`, `3` and `4` must FAIL. Today's `main` has no demo command, so `6` fails there |

## What changes

![teammates demo makes a throwaway sample folder and runs the real Teammates server over it, with the model and the coding agent scripted and every credential ignored; the page carries a Demo label](figures/what-changes.svg)

Only the model and the coding agent are stood in for. The server, the store, the team's own
workers, their tools, messages, tasks and the page are the real ones.

**What a person types:**

```diff
+ teammates demo            # a sample team in a throwaway folder, no key needed
  teammates init ~/my-team
  teammates start ~/my-team
```

**Docs:** update the Teammates starter page (`apps/docs/docs/catalog/starters/teammates.md`) with a
*Try it without a key* section before *Install it*, and the *Run a starter* page
(`apps/docs/docs/start/run-a-starter.md`) with a one-line pointer to it above *Add your model key*.
No new page.

## How it runs

```mermaid
flowchart LR
  U["teammates demo"] --> F["a temp sample folder · git · README · trusted"]
  F --> H["Teammates' start hook · the same one start uses"]
  M["the demo's script · per worker"] --> H
  K["the scripted coder · harness-manager"] --> H
  H --> P["the page · Demo label"]
```

The demo is one more caller of the start hook `teammates start` uses, with two in-process overrides
that already exist for tests. Nothing in the team, the workers' tools or the page branches on demo
beyond the label.

## What stays as it is

- `teammates init`, `start`, `serve` and `doctor`, and every folder a person has already made.
- The team's `WORKER.md` files and their tools. The script calls the tools the workers really have.
- The screen tests' stand-in server, kept for fast component work.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `scriptedModels`, a step-capable scripted model in `labs/test-support/contract.ts` | **Moves** into `@flow-state-dev/testing` so a published package can import it; the labs' tests import it from there |
| `scriptedHarness` in `@flow-state-dev/harness-manager`, and the start hook's `scriptedHarnessStepMs` override | **Builds on.** Every coding task in the demo runs on it |
| `teammatesApp(opened, overrides)`, the start hook with its `modelResolver` override | **Builds on.** The demo is a caller with both overrides set |
| The screen tests' stand-in server (`test/scripted-server.ts`) and the screenshots command | **Leaves alone.** The screenshots command could move onto the demo later; not this issue |
| Anything else that runs Teammates with no key | **None** outside tests. Searched `demo`, `sample`, `scripted`, `GOAL_HARNESS`, `no key` across `packages/` and `apps/`. `GOAL_HARNESS=stub` stubs the coder only |
| `createMockModelResolver` in `@flow-state-dev/testing` | **Leaves.** It scripts whole generations, not steps, so it can't wait between a tool call and its answer. Two scripted resolvers in one package; FIX-3285 folds them |
| FIX-3257, one way to start Flow State | **Coordinates.** When `flow-state` launches the app, it forwards `demo` like any other command |

| Adds | Existing piece considered | Why that doesn't fit, or how it is composed |
|---|---|---|
| A `demo` command | `start` with a flag | A flag on `start` opens the person's own folder, store and keys ([D1](DECISIONS.md#d1)). `demo` is `start`'s path over a folder it makes |
| The demo's script, per worker | The screen tests' stand-in server | The stand-in replaces the server; the script replaces only the model ([D2](DECISIONS.md#d2)). Composed from `scriptedModels` |
| A *Demo* label on the page | The pinned-setting notice the header already shows | Composed: the same header notice, read from the lab's context |

| The debt | |
|---|---|
| **Removes** | The copy of `scriptedModels` under `labs/test-support/`, and the CommonJS workaround two goal configs carry to load it |
| **Adds** | A script that names the team's tools and the sample's lines. Permanent by design, and the journey's goal check keeps it in step with the team |
| **Leaves** | Two scripted model resolvers in `@flow-state-dev/testing` (FIX-3285). The screen tests' stand-in server is a second, hand-written world; it stays for speed |

**Net: flat.** One command and one script are added; one copied helper and two workarounds go.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the real product path, read in a
browser, with no credential, in under five minutes. If wrong: a demo that proves only the screen,
or one that quietly needs a key.

**[The debt](#whats-already-here-and-the-debt), net flat:** a command and a script added, a copied
helper removed. If wrong: a script that drifts from the team, caught only when the demo breaks.

1. **[D1](DECISIONS.md#d1) · `teammates demo` runs in a throwaway sample folder it makes, never in
   yours.** If wrong: nobody can keep a demo conversation past the command's exit.
2. **[D2](DECISIONS.md#d2) · Only the model and the coding agent are scripted; the server, store,
   team and tools are real.** If wrong: a team or tool change breaks the demo until its script
   follows.
3. **[D3](DECISIONS.md#d3) · The demo reads no credential, even when the machine has them, and the
   page says the answers are scripted.** If wrong: a person with a key can't try their own key in
   the demo; they run `init` and `start` for that.

**Open: none.** Number 1 is the one to weigh: it names a public command. The reasoning and what
lost are in [DECISIONS.md](DECISIONS.md).

Feature · `teammates` + `testing` · small · no epic
