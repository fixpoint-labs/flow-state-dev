# FIX-3259 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are the
sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3259"] --> D1["D1 · teammates demo · a throwaway sample folder"]
  D1 -.->|"rejected"| X1["start --demo on your own folder · scripted turns land in your store"]
  I --> D2["D2 · script the model and the coder only"]
  D2 -.->|"rejected"| X2["the screen tests' stand-in server · proves the screen, not the product"]
  I --> D3["D3 · read no credential · label the page"]
  D3 -.->|"rejected"| X3["use keys when present · spends and reads gh's token"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · `teammates demo` runs in a throwaway sample folder it makes, never in yours

| | |
|---|---|
| **Instead of** | `teammates start --demo`, which would run the scripted team over the person's own folder |
| **Because** | The script answers from a README it knows. Over the person's folder it can't, and its scripted turns would land in their real store and team, next to real work |
| **Locks in** | A public command name, `demo`, on `teammates` now and on the `flow-state` launcher once FIX-3257 lands. A demo conversation is gone when the command exits |

![D1: where the demo runs. Chosen: a throwaway sample folder the command makes. Instead of: a flag on start over your own folder. Decides it: whether your folder, store and keys are touched. Price: nothing is kept after exit. Locks in the command name demo. Flips if the landing page needs a demo you come back to](figures/d1-sample-folder.svg)

It comes down to your own folder: a flag on `start` writes scripted turns into it.

**What would change my mind:** the landing page needs a demo a person comes back to. Then `demo`
takes a folder to keep, and still never opens one `init` made.

<a name="d2"></a>
## D2 · Only the model and the coding agent are scripted; the server, store, team and tools are real

| | |
|---|---|
| **Instead of** | The screen tests' stand-in server, which plays a hand-written world at the client |
| **Because** | The issue asks for a demo that shows the product work and backs browser tests. Only the real server proves messages, tasks, the store and a reload. The POC ran the whole journey this way in five seconds ([Settled](#settled)) |
| **Locks in** | The script calls the team's real tools by name (`sendMessage`, `createTask`, `readProjectSource`). A change to the team that renames one breaks the demo until the script follows; the goal check says so in CI |

![D2: what the demo stands in for. Chosen: only the model and the coding agent. Instead of: the screen tests' stand-in server. Decides it: what a pass proves, the product path or only the screen. Price: a team or tool change can break the demo. Speed is a tie. Locks in the tool names the script calls. Flips if the demo must run with no server at all](figures/d2-what-is-scripted.svg)

It comes down to what a pass proves: the stand-in proves only the screen.

**What would change my mind:** the demo must run in a browser with no server, as a static page.
Then the stand-in is the only option, and it would need its own label as a mock-up.

<a name="d3"></a>
## D3 · The demo reads no credential, even when the machine has them, and the page says the answers are scripted

| | |
|---|---|
| **Instead of** | Using whatever keys and sign-ins the machine already has, and falling back to the script only when there are none |
| **Because** | "Credential-free" has to hold on a developer's machine too. The POC's server read `gh`'s token from the host and showed a GitHub warning; with a model key it would spend it. A person must also never mistake a scripted answer for a model's |
| **Locks in** | The demo never turns into the real app in place: trying your own key is `init` and `start`. A line off the script gets one fixed answer |

![D3: credentials in the demo. Chosen: read none and label the page. Instead of: use the machine's keys when present. Decides it: what happens on a machine that has keys, nothing spent and no token read. Price: a line off the script gets a fixed reply. Locks in that the demo never becomes the real app in place. Flips if we want a demo on your own key](figures/d3-no-credentials.svg)

It comes down to a machine with keys: the fallback spends them and reads `gh`'s token.

**What would change my mind:** onboarding wants a "now try it on your key" step inside the demo.
That is a second mode with its own issue, not this one.

## Decided, not asked

- **`scriptedModels` moves into `@flow-state-dev/testing`,** and `labs/test-support/contract.ts`
  keeps only what is test-only (`pluggable`, `waitFor`). `teammates` takes `testing` as a runtime
  dependency for the demo. A copy inside `teammates` would be a duplicate helper (CLAUDE.md, common
  helpers). The two goal configs' CommonJS workaround goes with the move.
- **A script step is counted per turn,** from the tool results after the turn's own line, not
  across the history. The POC found the history count makes a second ask skip its first tool call.
- **The script states no fact.** Every fact on screen comes from a real tool read of the sample's
  README. That is what makes the goal check's drawn date mean something.
- **The sample folder is made like `init` makes one**: a git repository with a README, trusted,
  under the system temp folder, removed on exit. Its store and runs folder are inside it.
- **The label rides the header's existing notice,** read from the lab's context, so no screen
  branches on demo beyond it. It also replaces the harness and GitHub lines the header shows,
  which would otherwise describe the machine, not the demo.
- **Coding tasks run on the scripted coder,** as the screenshots command does. The journey
  needs none, but a person who asks for a code change gets a real task card and review on the
  sample folder instead of a refusal.
- **The goal check serves the demo in-process with a drawn README** (the POC's shape), and a
  second leg runs the real `teammates demo` command and times it. The convergence point for
  "no credential" is the demo's launch environment: every key variable cleared, and the GitHub
  token read skipped, at the one place the demo builds its server.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A recorded replay of a real model's run | Breaks on every change to items or tools, and can't answer a reload from a real store |
| A local model shipped with the demo | Needs a download and a GPU-sized machine; answers differ per run, so it can't back a test |
| The screenshots command as the demo | It is a one-shot photographer that exits; it already shares the scripted coder, and can move onto the demo later |
| A `demo` setting in the folder's settings | A setting can be left on by accident in a real folder; a command can't |

## Settled

- **The real server runs the whole journey on a scripted model with no key** — **CONFIRMED** by
  `poc/demo-journey/`. Launch to Chief of Staff relaying Researcher's facts in 5.1 s; Writer's task
  ended *Done* and its draft, with the README's drawn date, reached Chief of Staff; after a reload
  all of it was shown again. Control `DEMO_CONTROL=no-script` (the real resolver, no key): steps
  1 to 4 failed, launch passed. The premise held; nothing changed. It also found two things the
  spec now carries: the per-turn step count, and the host `gh` token read (D3).

## Analysis

*(Filled by the analysis pass before publishing.)*

## How it got here

- **Draft** — framed as one more caller of the start hook with the model and coder scripted,
  over a throwaway sample folder; built on the contract tests' scripted model and
  harness-manager's scripted coder, proven by a POC before drafting.

**Open: none.**
