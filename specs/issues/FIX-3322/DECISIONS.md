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
  D2 -.->|"rejected · a task re-run on Cursor loses its keys"| X2["Claude Code only"]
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
| **Because** | A task can be filed on one coder and re-run on another from its popup. A key that reaches only Claude Code makes the same task fail on Cursor. Codex gets the key too, but Teammates runs it `contained`, which reaches GitHub only: a key for another service (Linear) is readable there and the service is still unreachable. Widening Codex's network is a separate owner call, beside FIX-3323. Kitchen Sink's setting already hands one list to every harness (FIX-2421) |
| **Locks in** | The setting name `pass` under `teammates` in `settings.json`, and `TEAMMATES_PASS`. It is trusted-only: a folder nobody trusted can't name keys. A key named for Claude Code's skills also reaches Codex and Cursor runs |

| Question | Answer |
|---|---|
| **Who owns the value?** | The operator of the install. The list holds names; the values stay where the server's keys are (the launch environment, the install's `.flow-state/.env`) |
| **Where is it persisted?** | `settings.json` → `teammates.pass`, in the user file or a trusted folder's; `TEAMMATES_PASS` in the launch environment wins |
| **Who can change it?** | The operator. An untrusted folder's value is not read |
| **Which apps read it?** | Teammates only. Kitchen Sink keeps its own setting |
| **What happens to values that exist today?** | None exist. A name that is not a variable name is refused by name, at start, through the parser Kitchen Sink also uses (`parseHarnessPass`) |

![D2: which coders get a key the operator names. All three, chosen, beside Claude Code only. Decides it: a task re-run on another coder keeps its keys. Price: a key named for Claude's skills also reaches Codex and Cursor. Tie: an unnamed key reaches no coder either way. Flips if operators need different keys per coder](figures/d2-keys-every-coder.svg)

It comes down to a re-run on another coder: Claude-only makes the same task fail on Cursor.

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

**Amended 2026-12-21 (FIX-3346).** The owner asked for it, so the flip above applies as written:
`teammates.claudeUserSettings` (trusted-only, off by default, pinned by
`TEAMMATES_CLAUDE_USER_SETTINGS`, a checkbox in Settings → Coding) passes `userSettings: true` to
`claudeCodeHarness`, which loads `["user", "project"]`. The default is unchanged: a run is the same
whoever operates the machine. The operator's hooks still don't run (`disableAllHooks` is flag
settings, which win over user settings); checked on a real SDK run, with a `SessionStart` hook in
the user settings that ran only when the flag was removed.

## Decided, not asked

- **What the run loaded comes back as one keyed `data` line per run**, under a data type that
  `@flow-state-dev/claude-code` defines and exports, drawn by a renderer Teammates registers for
  that type. `ui` gets no renderer and `claude-code` gets no React. The type moves to
  `@flow-state-dev/core/harness` only when a second harness reports what loaded. Its
  fields, and only these: the model and the skill names from the SDK's `init` message (shown as a
  count, names when opened), each `CLAUDE.md` path from the `InstructionsLoaded` callback, and the
  effort. The effort is the one the run reports on its first tool hook; until a hook reports
  one, the line shows the effort asked for, labelled as asked (`effort high (asked)`), and a turn
  that uses no tool keeps that label. The first hook and a `CLAUDE.md` loaded mid-run update the
  same line. A harness that reports nothing draws no line.
- **The hook goes through the SDK, not the environment or a settings file.** It is an
  `InstructionsLoaded` callback in the SDK query options' `hooks`, merged beside the access
  mapping's `PreToolUse` callback where `withPreToolUse` builds them (`sdk/access.ts`). It is not
  the block's `hooks: HookFillsConfig` (`sdk/agent.ts`), which are FSD lifecycle fills. The POC
  shows it fires with `disableAllHooks` on; the repository's own hooks stay off (FIX-2421 D1).
- **Effort `variants` come from the SDK, never a static list:** each `supportedModels()` row's
  `supportedEffortLevels`, one `{ params: { effort } }` variant per level. `SdkModelEntry` in
  `sdk/model-list.ts` reads those fields beside the four it reads today. A row with no levels, or
  `supportsEffort: false`, gets no variants, so `listsModel` refuses an effort selection for that
  model and the task runs the default model with the refusal recorded.
- **One parser for a list of key names**: `parseHarnessPass` in `@flow-state-dev/core/harness`,
  beside `harnessEnv`. It splits a comma list (or takes an array), trims, drops blanks, dedupes,
  and returns the names that are not variable names. Kitchen Sink's `readHarnessTrust` and
  Teammates' settings schema (both `settings.json` and `TEAMMATES_PASS`) call it. Each host
  writes its own refusal, naming its own setting.
- **A Skill step is named from its call**, in ui's tool naming: `Used skill <name>`, and
  `used N skills` in a group. No hook is needed: the call carries `skill`. Harness-neutral.
- **Effort resolves in the harness value:** the fed model's `params.effort`, then the `effort`
  option, then Claude Code's own.
- **The setting feeds every coder through `extraEnv`**: Teammates resolves the names with
  `harnessEnv({ pass })` and hands the result to each factory's `extraEnv`, beside the GitHub
  account's variables, which win on a clash. It does not also extend a factory's own pass list.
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

## Notes from review

Inputs for the implementer, not instructions.

- **Codex network** ([greptile](https://github.com/fixpoint-labs/flow-state-dev/pull/6634#discussion_r4970849092)):
  "A Codex rerun can receive `LINEAR_API_KEY` and still fail on its first Linear request." Folded
  as a correction to [D2](#d2) and the debt's *Leaves* row.
- **Unverified effort** ([greptile](https://github.com/fixpoint-labs/flow-state-dev/pull/6634#discussion_r4970849097)):
  "Hide applied effort until it's observed, or label the value as requested effort instead."
  Folded as the `(asked)` label in *Decided, not asked*.
- **Payload size** ([cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6634#pullrequestreview-6402288210)):
  "Avoid re-emitting full `skillNames` on every `InstructionsLoaded` upsert (journal/SSE size)."
- **Four ingress paths** ([cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6634#discussion_r4970857521)):
  "a v1 could omit mid-run refresh and hook-sourced display effort ... without weakening the goal
  if `CLAUDE_EFFORT` + anti-game rules stay." The goal's `effort` signal reads the reported
  effort, so the first-hook update stays. A mid-run refresh is the implementer's to cut.
- **Emit path** ([cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6634#pullrequestreview-6402288210)):
  "`agent.ts` already handles `init` for spend/MCP; emitting keyed `data` there (and leaving
  `translate.ts` dropping `init`) avoids widening translate tests."
- **Fed model params** ([cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6634#pullrequestreview-6402288210)):
  "Today `harnessModelId` drops `params.effort`; implementation should mirror Cursor's feed
  resolution, not only add a default `effort` option."
- **Phasing** ([cursor](https://github.com/fixpoint-labs/flow-state-dev/pull/6634#pullrequestreview-6402288210)):
  "implementation PR 1 can land D1+D2 + goal legs `effort`/`keys`; PR 2 the line +
  `skills`/`instructions` legs."

- **Default effort on a model with no levels** (round 2, architect): the `effort` option is not
  checked against the list; only a fed selection is. The implementer checks what the SDK does with
  `effort` on such a model, and omits the option for it if the SDK refuses it.
- **Round 2** ([architect](https://github.com/fixpoint-labs/flow-state-dev/pull/6634#issuecomment-7824991629)):
  the shared parser, the effort source and the item's package, folded above; where the hook
  merges, made exact.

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
- **Review round 2** — the line's item type moved from `core/harness` into `claude-code`,
  because only Claude Code produces it; Kitchen Sink's key-name parsing was lifted into
  `core/harness` as `parseHarnessPass`, because Teammates would have copied it.

**Open: none.**
