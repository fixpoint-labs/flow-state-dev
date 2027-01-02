# FIX-3259 · Decisions

[Spec](SPEC.md) · **Decisions**

## The tree

```mermaid
flowchart TD
  I["FIX-3259"] --> D1["D1 · teammates demo · a throwaway sample folder"]
  D1 -.->|"rejected"| X1["start --demo on your own folder · scripted turns land in your store"]
  I --> D2["D2 · script the model and the coder only"]
  D2 -.->|"rejected"| X2["the screen tests' stand-in server · proves the screen, not the product"]
  I --> D3["D3 · read no credential and no home folder · label the page"]
  D3 -.->|"rejected"| X3["use keys when present · spends them and reads gh's token"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · `teammates demo` runs in a throwaway sample folder it makes, never in yours

| | |
|---|---|
| **Instead of** | `teammates start --demo` over the person's own folder |
| **Because** | The script answers from a README it knows. Over the person's folder it can't, and its turns would land in their real store beside real work |
| **Locks in** | A public command, `demo`, on `teammates` now and on the `flow-state` launcher after FIX-3257. A demo conversation is gone at exit |

![D1: where the demo runs. Chosen: a throwaway sample folder the command makes. Instead of: a flag on start over your own folder. Decides it: whether your folder, store and keys are touched. Price: nothing is kept after exit. Locks in the command name demo. Flips if the landing page needs a demo you come back to](figures/d1-sample-folder.svg)

It comes down to your own folder: a flag on `start` writes scripted turns into it.

<a name="d2"></a>
## D2 · Only the model and the coding agent are scripted; the server, store, team and tools are real

| | |
|---|---|
| **Instead of** | The screen tests' stand-in server |
| **Because** | Only the real server proves messages, tasks, the store and a reload. The POC ran the journey this way in five seconds ([Settled](#settled)) |
| **Locks in** | The script calls the team's tools by name (`sendMessage`, `createTask`, `readProjectSource`). A rename breaks the demo until the script follows; the goal check says so in CI |

![D2: what the demo stands in for. Chosen: only the model and the coding agent. Instead of: the screen tests' stand-in server. Decides it: what a pass proves, the product path or only the screen. Price: a team or tool change can break the demo. Speed is a tie. Locks in the tool names the script calls. Flips if the demo must run with no server at all](figures/d2-what-is-scripted.svg)

It comes down to what a pass proves: the stand-in proves only the screen.

<a name="d3"></a>
## D3 · The demo reads no credential and no `~/.flow-state`, even when the machine has them, and the page says the answers are scripted

| | |
|---|---|
| **Instead of** | Using the machine's keys, sign-ins and personal workers when present |
| **Because** | "Credential-free" has to hold on a developer's machine too. The POC's server read `gh`'s token from the host; with a model key it would spend it. A scripted answer must never pass for a model's |
| **Locks in** | The demo never becomes the real app in place: your own key is `init` and `start`. A line off the script gets one fixed answer |

![D3: credentials in the demo. Chosen: read none and label the page. Instead of: use the machine's keys when present. Decides it: what happens on a machine that has keys, nothing spent and no token read. Price: a line off the script gets a fixed reply. Locks in that the demo never becomes the real app in place. Flips if we want a demo on your own key](figures/d3-no-credentials.svg)

It comes down to a machine with keys: the fallback spends them and reads `gh`'s token.

## Decided, not asked

- **One convergence point for "nothing of the host"**: where the demo builds its server's
  launch environment. The child never calls `readOperatorGitHubToken`: it takes a no-token read,
  so neither `GITHUB_TOKEN` nor `gh` is reached. The environment drops every name the process
  already reads a credential or a credential store from, by the lists that already exist:
  `PROVIDER_ENV_VARS`, `GATEWAY_ENV_VARS`, the coding agents' keys, the token names in
  `HOST_REMOTE_PASS`, `TEAMMATES_AGENT_GITHUB_TOKEN`/`_GIT_NAME`/`_GIT_EMAIL`, and the
  config-dir names in `FOLDER_ENV_REFUSED` (`XDG_CONFIG_HOME`, `GH_CONFIG_DIR`,
  `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, …). `HOME` is an empty folder **beside** the sample's git
  root, under one temp parent, never inside it: `workingRepositoryTop` refuses a repository that
  holds `HOME`, and that refusal stays. So `~/.flow-state`, trust records and sign-ins are the
  demo's own, empty, and deleted at exit. No trust is granted: the sample has no `.env`, workers
  or plugins.
- **The overrides reach the server through the launch env.** `start` is supervised: its child
  re-runs the command with the parent's env, and `createAppCli` has one `start` hook. `demo`
  sets a marker naming the sample folder, then runs `start`'s path. The hook honours the marker
  only when it names the opened folder and that folder holds the file the demo wrote; anything
  else is refused by name, so the marker can't become `start --demo`.
- **`scriptedModels` moves to `@flow-state-dev/testing`** with a per-turn step field on each
  call. The POC found the history-wide count makes a second ask skip its first tool call.
  `labs/test-support/contract.ts` keeps `pluggable` and `waitFor`.
- **The script states no fact.** Every fact on screen comes from a real tool read.
- **The label** is a new lab-context field shown app-wide in a neutral style, not the notch's red
  problem line. In the demo the harness and GitHub lines are hidden: they would describe the
  machine, not the demo.
- **Coding tasks run on the scripted coder, named in the sample's settings.** The demo writes the
  `harness` setting in the sample's `.flow-state/settings.json` to the scripted agent, so a code
  change gets a real task card and review with no pick question. No demo-only default: with
  FIX-3258's first-ready default gone (#6565), the setting is the one way the demo picks.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A recorded replay of a real run | Breaks on every change to items or tools; can't answer a reload from a real store |
| A local model | A download and a large machine; answers differ, so it can't back a test |
| A `demo` setting in a folder | Can be left on by accident in a real folder |
| Serve the demo without the restart parent | A second way to start a server; settings and plugin pages that restart would break |

## Settled

- **The real server runs the journey on a scripted model with no key** — **CONFIRMED** by
  `poc/demo-journey/` (served in-process through `fsdev dev --config`, not the real command).
  Facts relayed 5.1 s after launch; Writer's task *Done* with the drawn date; all shown again
  after reload. `DEMO_CONTROL=no-script`: steps 1 to 4 failed. It also found the per-turn step
  count and the host `gh` read, both now above.

## Analysis

2026-12-16 · watermark 2026-12-15 (issue filed) · **Right approach, five folds.**

1. **Reuse** — sound: the start hook's overrides, `scriptedHarness`, `scriptedModels`. Two Adds
   were mis-rowed as composed (the label, the GitHub read). Folded.
2. **Prior art** — the screenshots command and the contract tests run this pattern already.
3. **Other shapes** — the rejected options are rejected correctly.
4. **New factors** — FIX-3258 (spec PR #6551) and FIX-3285. Recorded under *What's already here*.
5. **Necessity** — clear.
6. **Ergonomics** — `teammates demo` is fine; "prepared checkout" was undefined. Folded.
7. **Concerns** — folded: the overrides can't reach a supervised child through `commands`
   alone (the env marker); the demo read `~/.flow-state` and `gh` (an empty `HOME` beside the sample); two
   *Not done if* items had no signal (signal 6, control `read-host`); "in CI" had no job (Adds);
   the CommonJS workaround is in four goal files, not two (fact fix).

## How it got here

- **Draft** — one more caller of the start hook with the model and coder scripted, over a
  throwaway sample, proven by a POC first.
- **Review** — the credential list became the lists the process already reads, the GitHub read
  is skipped outright, and `HOME` moved beside the sample, because a security review showed
  `GITHUB_TOKEN`, enterprise tokens and config dirs bypassed the first list.
- **Analysis** — the overrides travel by launch env through the supervised `start`; `HOME`
  moves into the sample; signal 6 and a CI job added.

## Notes from review

- "For published `teammates` … a thin `@flow-state-dev/testing/scripted-models` subpath or a small teammates-local wrapper avoids 'CLI installs full test harness' semantics." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6556#discussion_r4939687132))
- "Treat this as an extension of the existing `GOAL_HARNESS` read in `teammatesApp` … one block that gates `modelResolver` when demo root + guard file match." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6556#discussion_r4939687138))
- "Signal 6 can be a disk/shim/env leg without completing 1–5 in Chromium, and happy path + `no-script` / `read-host` need not each pay a separate job cold-start." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6556#discussion_r4939687144))
- "Consider whether this must be a new workflow vs an extra step in the existing Playwright job (path-filtered), reusing Chromium cache keys." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6556#discussion_r4939687147))
- "Pair the move with fixing per-turn `step` in the framework … implementer should not copy [the POC's JSON scraping] into the shipping demo script." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6556#discussion_r4939687151))
- "Build the cleared-key list from the same inventory the server already respects (`PROVIDER_ENV_VARS` / gateway vars + `APP_KEYS` + harness agent keys)." — cursor ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6556#discussion_r4939687158))

These are inputs, not instructions. Adopt, adapt, or discard.

**Open: none.**
