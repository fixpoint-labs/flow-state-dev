# FIX-3258 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are the
sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3258"] --> D1["D1 · no git or no repository · coding off, the team starts"]
  D1 -.->|"rejected"| X1["refuse start until git exists<br/>no conversation without a dev toolchain"]
  I --> D2["D2 · a coding setting switches it off"]
  D2 -.->|"rejected"| X2["harness none<br/>one field means which and whether"]
  I --> D3["D3 · nothing chosen · ask once, naming the ready agents<br/>chosen · never swapped"]
  D3 -.->|"rejected"| X3["first ready, unasked<br/>runs on an account nobody chose for this app"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · No git, or no repository holding the folder, means coding is off; the team still starts

| | |
|---|---|
| **Instead of** | Refusing `init` and `start` until git is installed and a repository holds the folder (today, and FIX-3169 D1's assumption) |
| **Because** | Chat, research and writing need neither. The desktop app ships its own Node but no git, and a Mac without developer tools has a `git` that only opens an installer. The person learns why coding is off, and how to turn it on, in the start banner, `doctor`, the screen and Chief of Staff's answer |
| **Locks in** | Teammates no longer promises a repository. Anything that reads the working folder must answer "no working folder" instead of assuming one. The app kit's `gitRepository` option changes meaning for every app that sets it (today only Teammates): make a repository when git can, never refuse without one |

![D1, what a folder with no git or no repository gets. Chosen: the team starts with coding off and says why. Instead of: refuse to start until git exists. Decides it: someone with no developer toolchain gets a conversation. Price: every reader of the working folder must handle none](figures/d1-coding-off.svg)

It comes down to the person with no developer toolchain: today they get an error before any
conversation.

**What would change my mind:** evidence that Teammates' users all code, so a silent coding-off is
more confusing than a refusal.

<a name="d2"></a>
## D2 · A `coding` setting turns coding off on purpose

| | |
|---|---|
| **Instead of** | No switch: coding is on whenever a checkout exists. Or a `harness: "none"` value |
| **Because** | The issue's done-when is "disabling coding leaves conversations working", and a person in a repository who wants a research team has no other way to say so. A separate field keeps `harness` meaning only *which agent* |
| **Locks in** | A public setting, `teammates.coding` (default `true`), with `TEAMMATES_CODING` to pin it. It is trusted-only, like `harness`: a folder nobody trusted can't turn coding on |

![D2, how a person turns coding off. Chosen: a coding setting. Instead of: no switch. Decides it: a research team in a repository can say so. Price: one more setting](figures/d2-coding-setting.svg)

It comes down to the person who has a repository and doesn't want coding: without a switch, they
can't have that.

<a name="d3"></a>
## D3 · When no agent is chosen, the first coding task asks once and names the ready agents; a chosen agent is never swapped

| | |
|---|---|
| **Instead of** | Always Cursor when nothing is chosen, refused when Cursor isn't ready (today). Or the first ready agent with no question (this spec as first merged) |
| **Because** | A sign-in on the machine isn't consent to spend that account from this app: a prompt-injected request could otherwise run Claude Code or Codex on an account nobody chose here (security review). Asking once still ends the "log in to Cursor" dead end: the question names the agents that are ready. A choice (the `harness` setting, a *Code with* pick, a worker's `harness:`) is the person's word, so it is never rerouted: they hear why it can't run and what to run |
| **Locks in** | Teammates sets no implicit coding agent: the `?? "cursor"` default goes, and the harness kit's `defaultHarness` is only the `harness` setting. With nothing chosen, nothing is filed; Chief of Staff asks the person to pick in *Code with*, naming each ready agent (or what to run when none is). The pick sticks on the conversation, as *Code with* picks do today; the `harness` setting sets it for every conversation |

![D3, which agent a task runs on when nobody chose one. Chosen: none; the first unchosen task asks once and names the ready agents. Instead of: the first ready agent with no question. Decides it: an account nobody chose for this app is never used. Price: one pick before the first task runs](figures/d3-ask-once.svg)

It comes down to the account: first-ready spends one nobody chose for this app, and asking costs one
pick. "Once" is per conversation: until a pick or the setting names an agent, each coding request
in it gets the same question; after, none does.

**What would change my mind:** people finding the one question a chore. Then, when exactly one
agent is ready, write it as the conversation's pick, as if the person picked it. Never a priority
list.

## Decided, not asked

- **Two owners, on purpose.** Teammates resolves *whether* coding is on, once at start, from git,
  the repository and the setting. The harness kit resolves *which agent*, at each read, from the
  pick, then the setting, then the worker's `harness:`; with none, "nothing chosen". Readiness
  never picks an agent: it names the ready ones in the question and refuses a chosen one that
  isn't ready. Every consumer asks one of the two: the kits
  installed, the built-in roster, the start banner, `doctor`, the app context view, Chief of
  Staff's context, the composer and Settings.
- **Coding off withholds**, it doesn't disable: no coding agents filled or loaded (their packages
  are imported only when coding is on, in `start` and `doctor` alike), no worktrees cut, no
  repository check, no Coder on the built-in roster, no readiness checks. With a checkout, the
  workspace host stays for the read tools alone.
- **The harness kit's signal for coding off is no `workspace`**, which becomes optional. An empty
  agents slot can't be the signal: a plugin can fill it. With no workspace the kit serves the task
  board and nothing else: no coding flow, no readiness context, no *Code with* field. It is the
  convergence point: every coding piece the kit contributes is behind it.
- **Only two causes turn coding off silently**: no repository holds the folder, and git isn't
  installed or doesn't run *while no `.git` is anywhere above the folder*. The folder and its
  parents are walked for a `.git` (directory or file) before git is asked anything, so the
  refusals that protect the folder never depend on git running. One rule covers the no-git
  path: a `.git` at or above the folder and git doesn't run means refuse, write nothing, and
  say to install git or remove that `.git`. It has no home or ownership check of its own;
  with git, `workingRepositoryTop`'s home-repository refusal and git's own ownership refusal
  stay as they are. The walk is one helper exported from `@flow-state-dev/app/host` beside
  `workingRepositoryTop`, and fsdev's `trustRoot` moves onto it, so it is not a new walk in
  Teammates. "Doesn't run" is probed on its own (`git --version`), so the Mac's installer stub
  is told apart from a timeout or a broken `.git`, which stay errors. `doctor`'s git row reads
  the same resolver.
- **Chief of Staff learns coding is off from its context**, a line with the reason and the
  remedy, never from its `WORKER.md`. `TEAM.md` stops asserting a git checkout.
- **The read tools stay in the catalog** with no checkout, so no worker file is refused at load,
  and answer that this install has no working folder.
- **A folder worker on the coding flow while coding is off is refused at start**, naming its file
  and the `coding` setting. Workforce has no skip-and-report path, and adding one for this case is
  a new mechanism; the refusal is today's, with a better reason.
- **The screen marks the resolved agent** from the harness kit's readiness rows, never its own
  copy, when a pick, the setting or a worker names one; with nothing chosen it marks none and
  says to pick in *Code with*. The app context's `folder` becomes nullable and carries the coding state.
- **The agent is resolved once per filing and frozen on the task**, by the same helper the
  refusal, the context line and the screen's default mark read: pick, then the `harness` setting,
  then worker `harness:`. With none of them, the helper answers "nothing chosen" and the ready
  agents, and the filing is refused with that question.
- **The three coding states, wired one way:**

  | State | Workspace host (reads) | Kit `workspace` | Agents loaded | Coder |
  |---|---|---|---|---|
  | No git, or no repository | none: the read tools answer "no working folder" | absent | no | no |
  | A repository, `coding: false` | yes | absent | no | no |
  | A repository, coding on | yes | yes | yes | yes |

- **The harness kit's `defaultHarness` stays a string**, and Teammates passes it only when the
  `harness` setting names one. The agent's default model follows the resolved agent. The kit's
  refusal for nothing chosen names the ready agents; harness-manager is published, so its
  implementation PR carries a changeset.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Keep every coding piece installed and mark each agent not ready with "coding is off" | Smallest change, and it leaves Coder on the roster, *Code with* on the composer and three agent packages loaded: what the issue asks to move behind coding |
| Coding agents as plugins, off unless added | The right end state, maybe. A plugin-epic decision; this spec leaves the seam for it |
| Teammates alone withholds coding (no agents filled, `.without` the coding flow), with no harness-kit change | Less change to a published package, but the kit builds its coding flow eagerly and refuses an empty agents slot, so Teammates would have to fake one; and an empty slot can't mean "off" when a plugin can fill it. Optional `workspace` is one signal every app can use |
| The first ready agent, in the order Cursor, Claude Code, Codex, with no question (D3 as first merged) | Runs on an account nobody chose for this app; a security review found a prompt-injected request could spend it. Chosen by Jake over this, 2026-12-16 |
| Keep Cursor as the implicit default, and name the ready agent in its refusal | Keeps the friction the issue names, and Cursor is still an account nobody chose |
| Swap an unready chosen agent for a ready one | Silent rerouting is what the issue rules out, and it runs work on an account the person didn't pick |

## Analysis

2026-12-16 · watermark 2026-12-15 (issue filed) · **Right approach, with changes.**

1. **Reuse** — every Adds row extends an existing piece: `workingRepositoryTop`, the kit settings,
   the kit's `defaultHarness` and readiness rows. The no-folder answer reuses the read tools'
   refused result. See [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt).
2. **Prior art** — Aider's `--no-git` and VS Code without git both keep chat or the editor and drop
   only git features, with an install remedy. Backs D1. Ordered fallbacks (LiteLLM) matched the first-merged D3, which the amendment drops; never
   swapping a chosen agent is stricter.
3. **Other shapes** — moving the task board out of the coding kit (FIX-3282) is bigger and left out.
4. **New factors** — FIX-3259 (credential-free demo) can share the stub model and scripted agents;
   FIX-3174 and FIX-3161 must not assume a checkout; FIX-3270 bears on reading readiness at filing.
5. **Necessity** — right size: the done-when needs D1 and D2; D3 absorbs FIX-3193.
6. **Ergonomics** — a string `defaultHarness` is an order of one. Folded; dropped by the D3 amendment.
7. **Concerns** — folded: the kit's off signal is no `workspace` (A); the workspace host stays for
   reads (B); a folder coding worker is refused by name, not skipped (C); git's "doesn't run" gets
   its own probe (D); the goal's *default* legs need per-agent readiness (E). Recorded: imports
   behind coding in `doctor` too (F), first-ready in harness-manager with a changeset (G; the D3 amendment drops first-ready), the app
   context shape (H).

## How it got here

- **Draft** — framed as "coding is an optional part of an install"; one start-up resolver for
  whether coding is on, the harness kit's existing default made readiness-aware for which agent;
  builds on the readiness mixin, the task board and FIX-3169's `init`.
- **Analysis** — named the kit's off signal (no `workspace`), kept the workspace host for reads,
  and chose refusal over skipping for a folder coding worker.
- **Amendment, D3** — after a security review, Jake chose "ask once, naming the ready agent" over
  first-ready: no implicit agent, the first unchosen task asks. The `defaultHarness` order and the
  Cursor default are dropped.
- **Review** — walk parents for `.git` before git runs (security review); then one no-git rule
  in place of separate home and other-owner checks, and one shared walk helper (architect pass).
- **Order** — with no pick, the `harness` setting comes before a worker's `harness:`, as the
  code and the docs already had it (Jake, 2026-12-22, after PR 6615 merged).

## Notes from review

- "`coding-board` `runOf` still mixes frozen claim, reported spend, and worker setting for display; unless the helper also owns that branch, call the debt 'three spellings → one for assignment, board display may still delegate.'" — cursor[bot] ([review](https://github.com/fixpoint-labs/flow-state-dev/pull/6551#pullrequestreview-6363465943))
- "*no-git* / *coding off* / '0 readiness checks' are better as a thin CLI goal plus in-process `teammatesApp` tests for resolver + conditional install; reserve `runs-from-its-folder` for paths that already need full harness filing." — cursor[bot] ([review](https://github.com/fixpoint-labs/flow-state-dev/pull/6551#pullrequestreview-6363465943))

- "If implementation struggles here, the lighter shape is an explicit `codingEnabled` passed at kit construction (kit doesn't infer mode from missing config)." — cursor[bot] ([thread](https://github.com/fixpoint-labs/flow-state-dev/pull/6551#discussion_r4939602323))

These are inputs, not instructions. Adopt, adapt, or discard.

**Open: none.**
