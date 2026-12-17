# FIX-3322 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Three decisions are
the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3322"] --> D1["D1 · high effort unless the model names another"]
  D1 -.->|"rejected · medium is today's weak coder"| X1["Claude Code's own default"]
  I --> D2["D2 · the operator names keys · every coder gets them"]
  D2 -.->|"rejected · a task re-run on Codex loses its keys"| X2["Claude Code only"]
  I --> D3["D3 · personal settings stay out"]
  D3 -.->|"rejected · an output style leaked into runs"| X3["load the operator's ~/.claude"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Teammates' Claude Code coder thinks at high effort unless its model names another

| | |
|---|---|
| **Instead of** | Claude Code's own default, which is medium for these runs (POC) |
| **Because** | The owner's complaint is a weak coder. Medium is the largest of the three causes the POC found, and the CLI the owner compares against thinks harder. The model's own `params.effort` still wins, as Cursor's params do (FIX-2878) |
| **Locks in** | Every Teammates coding task on Claude Code costs more tokens and takes longer than today. Other hosts of the package keep Claude Code's default, so nothing changes for them until they opt in |

![D1: what effort Teammates' Claude Code coder thinks at. High unless the model names another, chosen, beside Claude Code's own default. Decides it: the quality the owner asked for. Price: more tokens and time per task. Tie: a model selection's effort wins either way. Flips if high costs more than the tasks gain](figures/d1-effort-high.svg)

It comes down to the quality the owner asked for: the default leaves the coder at medium.

**What would change my mind:** runs at high that time out or cost noticeably more for no better
result on the tasks Teammates gets. Then `medium` stays the default and FIX-3324's picker lets a
person raise it per task.

<a name="d2"></a>
## D2 · The operator names the keys a coding run gets, and a named key reaches all three coders

| | |
|---|---|
| **Instead of** | Naming keys for Claude Code only |
| **Because** | A task can be filed on one coder and re-run on another from its popup. A key that reaches only Claude Code makes the same task fail on Codex. Kitchen Sink's setting already hands one list to every harness (FIX-2421) |
| **Locks in** | The setting name `pass` under `teammates` in `settings.json`, and `TEAMMATES_PASS`. It is trusted-only: a folder nobody trusted can't name keys. A key named for Claude Code's skills also reaches Codex and Cursor runs |

| Question | Answer |
|---|---|
| **Who owns the value?** | The operator of the install. The list holds names; the values stay where the server's keys are (the launch environment, the install's `.flow-state/.env`) |
| **Where is it persisted?** | `settings.json` → `teammates.pass`, in the user file or a trusted folder's; `TEAMMATES_PASS` in the launch environment wins |
| **Who can change it?** | The operator. An untrusted folder's value is not read |
| **Which apps read it?** | Teammates only. Kitchen Sink keeps its own setting |
| **What happens to values that exist today?** | None exist. A name that is not a variable name is refused by name, at start |

![D2: which coders get a key the operator names. All three, chosen, beside Claude Code only. Decides it: a task re-run on another coder keeps its keys. Price: a key named for Claude's skills also reaches Codex and Cursor. Tie: an unnamed key reaches no coder either way. Flips if operators need different keys per coder](figures/d2-keys-every-coder.svg)

It comes down to a re-run on another coder: Claude-only makes the same task fail there.

**What would change my mind:** an operator who must keep a key from one vendor's process. Then
the setting takes a per-coder map, which is a later, additive change.

<a name="d3"></a>
## D3 · Personal `~/.claude` settings stay out of Teammates runs

| | |
|---|---|
| **Instead of** | Loading the operator's user settings, so a run matches the operator's own terminal |
| **Because** | FIX-2421 D2 kept them out after an output style from them showed in runs. A Teammates run serves the team, and should behave the same whoever operates the machine. The repository's `CLAUDE.md`, skills and agents load, and the POC shows they apply |
| **Locks in** | "Like the CLI" means like the CLI in this repository. The owner's personal skills, agents and `CLAUDE.md` don't apply to Teammates runs |

![D3: whether a Teammates run loads the operator's personal Claude Code settings. Keep them out, chosen, beside loading them. Decides it: a run behaves the same whoever operates the machine. Price: the owner's personal skills don't apply. Tie: the repository's CLAUDE.md and skills load either way. Flips if the owner wants personal skills in Teammates runs](figures/d3-personal-settings-out.svg)

It comes down to the same run for whoever operates: loading them makes it the operator's.

**What would change my mind:** the owner wants personal skills in these runs. Then it becomes a
trusted-only Teammates setting that opts in, off by default, never the default.

## Decided, not asked

- **What the run loaded comes back as one keyed `data` line per run**, under a neutral data type
  in `@flow-state-dev/core/harness`, drawn by a renderer in `ui` that Teammates registers. It is
  filled from the SDK's `init` message (model, skills, agents) and the `InstructionsLoaded`
  callback (each `CLAUDE.md`), and its effort is the one the run reports on its first tool hook,
  else the one asked for. A `CLAUDE.md` loaded mid-run updates the same line. A harness that
  reports nothing draws no line.
- **The hook goes through the SDK, not the environment or a settings file.** It is a callback in
  the run's query options, merged with the access mapping's `hooks`. The POC shows it fires with
  `disableAllHooks` on; the repository's own hooks stay off (FIX-2421 D1).
- **A Skill step is named from its call**, in ui's tool naming: `Used skill <name>`, and
  `used N skills` in a group. No hook is needed: the call carries `skill`. Harness-neutral.
- **Effort resolves in the harness value:** the fed model's `params.effort`, then the `effort`
  option, then Claude Code's own.
- **The setting feeds every coder through `extraEnv`**; the GitHub account's variables win on a
  clash.
- **Web search and fetch stay off.** Whether a coding run may reach the web is an owner call
  about network reach and fetched instructions, not this issue's: FIX-3323.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Show what loaded as a `status` item | Transient, and Teammates turns status lines off. Gone on reload |
| Show it in the task's run record | More plumbing for the same line, and a view per host |
| Build the line from the options Teammates passed, as Kitchen Sink's header does | States what was asked for, not what loaded. The goal check's `no-project-settings` control exists to catch this |
| Pass `LINEAR_API_KEY` by default | Chooses which secret leaves the server for the operator |
| Effort `max` by default | Slower and costlier again, for gains the owner didn't ask for |

## Settled

- **The coder thinks at medium effort today, and `effort` moves it** — **CONFIRMED** by
  `poc/what-the-run-loads/`: with the harness's own options, the run's `PostToolUse` hook reports
  `medium`; with `effort: "high"`, `high`.
- **Callback hooks fire with `disableAllHooks` on, and name what is needed** — **CONFIRMED**,
  same run: `InstructionsLoaded` names the repository's `CLAUDE.md`; `PostToolUse` names the
  Skill call's `skill`.
- **The `init` message lists what loaded** — **CONFIRMED**, same run: model, 67 skills by name,
  agents and plugins. The premise held; nothing changed.

## Analysis

2026-12-17 · watermark 2026-12-17 (issue filed) · **Right approach.** Run by the author
inline (no fresh sub-agent in this session): weigh it as the author's.

1. **Reuse** — every Adds row composes an existing piece ([Builds on / Adds](SPEC.md#whats-already-here-and-the-debt)).
2. **Prior art** — Cursor's model params (FIX-2878) and Kitchen Sink's pass setting (FIX-2421).
3. **Other shapes** — in *Considered and dropped*.
4. **New factors** — open PR 6573 (FIX-3258) edits the same Teammates settings files; textual only.
5. **Necessity** — each part is a cause the POC confirmed.
6. **Ergonomics** — one setting for an operator, one option for a host.
7. **Concerns** — D3 narrows "like the CLI". Recorded as the one to weigh.

## How it got here

- **Draft** — framed as three gaps between Teammates and a Claude Code run (effort, keys,
  visibility), confirmed by a POC; effort follows Cursor's model params, keys reuse `harnessEnv`
  and `extraEnv` as Kitchen Sink does, and visibility is one keyed line from the SDK's own
  reports.

**Open: none.**
