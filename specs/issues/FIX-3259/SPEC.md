# FIX-3259 · A credential-free demo that runs one delegated task end to end

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **tries Teammates first, with no model key** | `teammates start` opens, and every line fails at the model call | `teammates demo` opens a sample team. Chief of Staff asks Researcher for facts, Researcher answers, Writer drafts as a task, in seconds |
| **has keys, `gh` and their own `~/.flow-state` workers** | n/a | The demo reads none of them and writes nothing there ([D3](DECISIONS.md#d3)) |
| **sends a line the demo has no script for** | n/a | Gets one fixed answer saying this is a demo, pointing at the suggested lines |
| **reloads the page mid-demo** | n/a | Sees the same conversation, messages and finished task, until the command exits |
| **records the landing page, or writes a browser test** | Needs a key, and every run differs | Runs the same journey on the real server, the same way each time |

## The goal, and how we'll know it's met

**From a prepared checkout, with no provider credential and no coding-agent login, a person
starts the demo, asks Chief of Staff to gather facts, watches Researcher answer, asks for a short
draft that Writer delivers as a task, reloads, and sees all of it again, in under five minutes.**

| Is it the right goal? | |
|---|---|
| **The real need** | The issue: "a scripted demo with no model key or coding-agent login lets a first-time user see the product work. The same run can back browser tests and the landing-page recording" |
| **Smaller, and rejected** | "The UI fixture plays the journey." It proves the screen, not the product: no store, messages, task board or reload |
| **Bigger, and not this issue's** | A hosted sandbox with nothing installed. A demo that switches to your own key |
| **Not done if** | It passes only in-process while the real command runs on the real resolver · a fact on screen was written into the script · a key or `gh`'s token is read · `~/.flow-state` changes · nothing on screen says the answers are scripted |

```mermaid
flowchart LR
  I["a sample README · date drawn per run"] --> S["teammates demo · the real command"]
  S --> B["a browser · ask facts · ask a draft · reload"]
  B -->|"answer and draft carry the date · shown again after reload · Demo label · gh never called · under 5 min"| P["PASS"]
  C["control · no script · real resolver, no key"] -.-> S
  B -.->|"under the control"| F["must FAIL · no answer carries the date"]
```

The check reads the browser and the disk. Only a real tool read can put the drawn date on screen.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-first-time-user-runs-the-demo/` · scripted model · a real browser · run by the implementer, and in a new CI job (pages built, Chromium) · verdict in the implementation PR |
| **Signal** | `1` Chief of Staff shows Researcher's answer with the date. `2` Researcher's conversation shows the message and answer. `3` one Writer task ends *Done*; its draft with the date reaches Chief of Staff. `4` after a reload, all of it again. `5` the *Demo* label is on screen. `6` with sentinels planted (a provider key, `GITHUB_TOKEN`, `GH_TOKEN`, `GH_ENTERPRISE_TOKEN`, a `GH_CONFIG_DIR` holding another), a recording `gh` shim on `PATH`, a GitHub stub, and a temp `HOME` whose `.flow-state` holds a personal worker: no sentinel reaches the stub, the log or the shim, that worker is not on the roster, and `HOME/.flow-state` is unchanged. `7` the real `teammates demo` reaches `1` within five minutes of launch. `8` a code-change ask files a Coder task with no pick question, and the sample's settings name the scripted agent |
| **Input** | The demo's own sample. The demo prints its folder; the check redraws the README's date there before the first ask. Another date or product name must pass too |
| **Anti-game** | Read the browser and the disk, never server state or the script |
| **Control that must fail** | `GOAL_CONTROL=no-script` (real resolver, no key): `1` to `4` FAIL. `GOAL_CONTROL=read-host` (the host env and `HOME` passed through): `6` FAILS on a sentinel reaching the stub and the personal worker on the roster. `main` has no `demo`, so `7` fails |

"Prepared checkout" means `pnpm install` and the pages built; the five minutes start at launch.

## What changes

![teammates demo makes a throwaway sample folder and runs the real Teammates server over it, with the model and the coding agent scripted and every credential ignored; the page carries a Demo label](figures/what-changes.svg)

```diff
+ teammates demo            # a sample team in a throwaway folder, no key needed
  teammates init ~/my-team
  teammates start ~/my-team
```

**Docs:** update `apps/docs/docs/catalog/starters/teammates.md` with a *Try it without a key*
section before *Install it*, and `apps/docs/docs/start/run-a-starter.md` with a one-line pointer
above *Add your model key*. No new page.

## How it runs

```mermaid
flowchart LR
  U["teammates demo"] --> F["a temp sample · an empty HOME beside it · credential env dropped"]
  F --> R["start's supervised path · child inherits the env"]
  R --> H["the start hook · demo marker matches the folder"]
  M["the demo's script"] --> H
  K["the scripted coder"] --> H
  H --> P["the page · Demo label"]
```

`demo` makes the sample, then runs `start`'s own path over it, so restarts work. The overrides
reach the server through its launch environment, honoured only for the folder the demo made.

## What stays as it is

`init`, `start`, `serve`, `doctor` and every existing folder. The team's `WORKER.md` files and
tools. The screen tests' stand-in server.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `scriptedModels` in `labs/test-support/contract.ts` | **Moves** to `@flow-state-dev/testing`, gaining a per-turn step count. Its home is decided here so FIX-3285 doesn't move it twice |
| `scriptedHarness`, and the start hook's `modelResolver` and `scriptedHarnessStepMs` overrides | **Builds on** |
| The supervised `start` (the restart parent re-runs the command with its env) | **Builds on.** The demo is one more launch of it |
| The stand-in server and the screenshots command | **Leaves alone** |
| Anything else that runs Teammates with no key | **None** outside tests. Searched `demo`, `sample`, `scripted`, `GOAL_HARNESS` across `packages/` and `apps/` |
| FIX-3257 (one launcher) · FIX-3258 (start without git) | **Coordinates.** The launcher forwards `demo`. The sample is a git repository, so it needs git until 3258 lands |

| Adds | Existing piece considered | Why that doesn't fit, or how it is composed |
|---|---|---|
| A `demo` command | `start --demo` | That opens the person's own folder ([D1](DECISIONS.md#d1)). Composed: `demo` runs `start`'s path |
| A demo marker in the launch env | `createAppCli`'s one `start` hook | The hook runs in the supervised child, so only the env reaches it |
| The demo's script | The stand-in server | It replaces the server; the script replaces only the model ([D2](DECISIONS.md#d2)) |
| A *Demo* label, app-wide | The notch's problem line | That is a per-conversation red alert. The label is neutral, on a new lab-context field |
| A CI job for the goal | The sweep goals' CI | None runs a browser over Teammates today |

| The debt | |
|---|---|
| **Removes** | The labs' copy of `scriptedModels`, and the CommonJS workaround in four goal files |
| **Adds** | A script that names the team's tools and the sample's lines; permanent by design, kept in step by the goal check. `teammates` installs pull in `testing` |
| **Leaves** | Two scripted resolvers in `testing` (FIX-3285) |

**Net: flat.** A command, a script, a label and a CI job added; a copied helper and four workarounds go.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the real command and product
path, in a browser, with no credential, under five minutes. If wrong: a demo that proves only the
screen, or one that quietly reads your keys.

**[The debt](#whats-already-here-and-the-debt), net flat.** If wrong: a script that drifts from the
team, caught only in CI.

1. **[D1](DECISIONS.md#d1) · `teammates demo` runs in a throwaway sample folder, never yours.**
   If wrong: nobody keeps a demo conversation past exit.
2. **[D2](DECISIONS.md#d2) · Only the model and the coding agent are scripted.** If wrong: a tool
   rename breaks the demo until its script follows.
3. **[D3](DECISIONS.md#d3) · The demo reads no credential and no `~/.flow-state`, and says it is
   scripted.** If wrong: nobody can try their own key inside the demo.

**Open: none.** D1 is the one to weigh: it names a public command.

Feature · `teammates` + `testing` · small · no epic
