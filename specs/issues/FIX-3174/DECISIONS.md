# FIX-3174 · Decisions

[Spec](SPEC.md) · **Decisions**

Three calls are this issue's to sign. The walk, the trust record and the plugin enable are
FIX-3171's, FIX-3165's and FIX-3173's; this spec adds one kind of root to them and reopens none.

## The tree

```mermaid
flowchart TD
  I["FIX-3174"] --> D1["D1 · bind the files by hash"]
  D1 -.->|"rejected · the ship gate refuses it"| X1["trust once, re-accepted"]
  I --> D2["D2 · claude reads skills only"]
  D2 -.->|"rejected · dropping tools widens what an agent may do"| X2["subagents become workers"]
  I --> D3["D3 · AGENTS.md is an org reference"]
  D3 -.->|"rejected · a workforce concept, not these kits'"| X3["a new org-wide instruction slot"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · A kit's files load only while their hash equals the one `init` recorded

| | |
|---|---|
| **Instead of** | Trust once ([FIX-3166 A1](../../epics/FIX-3166/DECISIONS.md#decided-trust)), re-accepted by the owner for these folders: a skill a later pull changes loads on the next start without asking |
| **Because** | `.agents/` and `.claude/` change in most pulls, and agent tooling writes them. A skill is a prompt, so it steers what a worker does. The plugin enable already binds what was shown, checks it at load and fills from the hashed bytes. Reusing it adds no second mechanism (owner note, 2026-12-14) |
| **Locks in** | Each slot with `from: "working-root"` is gated: trusted folder, then the hash of the files its kit's patterns match. A mismatch drops that kit's files and is a report line naming `init`, never an install failure. The hash sits in the folder's `trust.json` entry, per kit, beside `plugins`. `init` shows the files and records it. Lands after [#6476](https://github.com/fixpoint-labs/flow-state-dev/pull/6476), whose put-back must restore it |

![D1: what binds a repo's .agents and .claude files. Bind by hash, chosen, beside trust once. Decides it: whether a pulled change loads without asking. Price: a pull that touches a skill stops the kit's files until init. Locks in the per-kit hash in trust.json. Flips if the owner judges re-confirming after pulls too costly](figures/d1-bind-by-hash.svg)

It comes down to a pulled change: trust once loads it unseen; the hash stops it until `init`.

**What would change my mind:** the owner finds that `init` after each pull costs more than the
risk. Then the honest answer is to re-accept trust once, in writing, not a weaker hash.

<a name="d2"></a>
## D2 · The `claude` kit reads `.claude/skills/` only

| | |
|---|---|
| **Instead of** | Also reading `.claude/agents/*.md` as workers |
| **Because** | A Claude Code subagent names Claude Code's tools and model. `WORKER.md` refuses `tools:`. Dropping the key would give the worker the default tools, so a read-only subagent could gain more. A mapping is its own design |
| **Locks in** | No worker comes from `.claude/`. `.claude/agents/` is not listed, so it is not a report line either. A later issue adds it with a tool mapping |

![D2: what the claude kit reads. Skills only, chosen, beside skills and subagents as workers. Decides it: a subagent's tool limit would be lost. Price: Claude Code users get no workers from .claude/agents. Locks in no worker from .claude. Flips if someone asks with a tool mapping](figures/d2-skills-only.svg)

It comes down to a subagent's tool list: as a worker it is lost, and the agent gains tools.

<a name="d3"></a>
## D3 · `AGENTS.md` reaches every worker as an org reference

| | |
|---|---|
| **Instead of** | A new org-wide instruction slot in workforce that every worker's prompt carries |
| **Because** | Workforce has no org-wide instruction today, and adding one is a workforce change any kit would use. Coding harnesses already read `AGENTS.md` in their own checkout. A reference reaches every worker with no new concept |
| **Locks in** | One org reference from `AGENTS.md`, read on demand. If workforce later gains an org-wide instruction, the kit fills that instead |

![D3: where AGENTS.md goes. An org reference, chosen, beside a new always-on instruction slot. Decides it: no new workforce concept. Price: a worker reads it only when it looks it up. Locks in one org reference. Flips if workforce gains org-wide instructions](figures/d3-org-reference.svg)

It comes down to the new concept: always-on needs a workforce slot; a reference needs none.

## Decided, not asked

- **The convergence point is the walk's gate** (`engine/folder/fill.ts`). Every slot with
  `from: "working-root"`, from any kit, passes it: folder scope trusted (`folders.trusted`),
  then the kit's recorded hash (handed in by the host, as `enables` is). The gate reads each
  file once, hashes, and the reader gets those bytes. The one writer of the hash is `init`'s
  grant (`confirmTrust` → `grantTrust`). `init --trust` accepts a change with no prompt, as it
  does for A1 (b)'s values. The user scope and an app's own folder have no working root here.
- **Only the patterns' fixed prefixes are listed** (`.agents/skills/`, `AGENTS.md`,
  `.claude/skills/`). `settings.json`, `settings.local.json`, `.mcp.json` and hooks are never
  listed, read, hashed or reported, and neither kit reads settings, so no key reaches a slot
  (FIX-3229). A file under a prefix that no slot reads is an ordinary report line.
- **Links are refused, never followed** ([FIX-3166 ER-5](../../epics/FIX-3166/DECISIONS.md#who-owns-what)).
  The epic note names `openKitFolder`; on `main` it is `openRoot` and `listFiles`. Where
  `.claude/skills` is a link (this repo), the `claude` kit fails the install, naming the link
  and saying the `agents` kit reads its target. Install `agents` only here.
- **A root kind, not a scope.** The walk refuses two scopes of one kind, so the working root
  is matched only against the slots that ask for it. Workforce's own `workforce/` patterns never
  reach the repo root.
- **Both kits ship from `@flow-state-dev/workforce/kit`**, `requires: [workforce]`, and fill
  workforce's `skills` and `references` slots through `contributes`. Their readers make the
  entries `read-skill.ts` and `read-document.ts` make, at the org level. No new package.
- **Names.** `from: "working-root"` uses the glossary's *Working root*; no term is coined or retired.

## Considered and dropped

- **Hash each file, keep the unchanged ones loading.** Friendlier after a pull, but a second
  granularity beside the plugin's whole-tree enable. Dropped for one mechanism.
- **Extra `folder` scopes** (the epic's amendment). Refused by the walk, and every kit's patterns would match there.
- **Hash the whole `.claude/` folder.** It reads `settings.local.json`, which Claude Code rewrites often.

## Open

None.

## Settled

No POC. Each claim rests on code read on `main` at `ebbc83e6`: the walk refuses two scopes of
one kind and every link (`fill.ts`, `tree.ts`); `confirmTrust` asks again per kit not
confirmed; `.claude/skills` and `.claude/agents` are links into `.agents/` in this repo.

## Analysis

### Analysis · 2026-12-14 · watermark `ebbc83e6`

Run inline: this dispatch had no sub-agent tool.

**Verdict:** right approach, at this size.

1. **Reuse.** Extends the walk, `trust.json` and `init`; reuses the enable's check and workforce's entries.
2. **Prior art.** direnv binds `.envrc` by content and asks again after each change (D1). Claude Code and VS Code trust once.
3. **Other shapes.** Per-file hashes; extra scopes (dropped above).
4. **New factors.** #6476 rewrites the allow file's writer.
5. **Necessity.** Today no kit can reach beside `.flow-state/`.
6. **Ergonomics.** One `init` after a pull that touches a skill.
7. **Concerns.** None that change the approach.

## Notes from review

None yet.

## How it got here

- **Draft** — the owner's separate kits, read through one new root kind on FIX-3171's walk,
  bound by the plugin enable's hash and confirmed by `init`; `.claude/agents/` cut and
  `AGENTS.md` made a reference.
