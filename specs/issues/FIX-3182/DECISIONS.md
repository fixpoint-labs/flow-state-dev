# FIX-3182 · Decisions

[Spec](SPEC.md) · **Decisions**

No numbered decisions. The plan's shape is the closure rule's, and its goal is the epic's. What
follows are the calls that hold the plan's direction.

## The tree

```mermaid
flowchart TD
  I["FIX-3182 · closure"] --> P["the closure rule · one main commit · four parts"]
  I --> G["one new goal · legs a, c, d and the repository check"]
  G -.->|"rejected · each passes alone"| X1["the children's goals only"]
  I --> B["leg b · Teammates' own goal plus two git commands"]
  I --> K["a control per leg"]
  K -.->|"rejected · already green for leg b"| X2["today's main as the one control"]
  I --> S["leg d's principals · a test-only fixture resolver"]
  S -.->|"rejected · guesses an unapproved spec"| X3["a sign-in shape chosen here"]
```

The tree carries no decision cards: each edge is a rule the epic or the closure rule already set,
or an engineering call below.

<a name="keys-per-install"></a><a name="keys-per-app"></a>
## Decided by the owner: keys per install

Jake, 2026-12-13, verbatim: "yes, do one key file per install and file BYOK. Org level BYOK would
be the target, not user level. ... for right now we are focused on single user setups with only
keeping things open for multi-org later." It replaces his 2026-12-12 per-app wording ("for now it
can be per app"). `~/.flow-state/` is the personal layer (settings, plugins, workers, trust), never
keys; keys live in the install folder's `.flow-state/.env`, launch env overrides (FIX-3230). So leg
d asserts that every model call on a multi-principal host, a generator's and an evaluator's, uses
the install's key, that a second app on the same install resolves the same key, and that a key in
`~/.flow-state/.env` is not read; it asserts no key per principal.
Leg d keeps the data half (ER-9): principals and tenants land in separate directories and read
none of each other's. Leg d depends on FIX-3212, which removes the per-principal key path and
into which FIX-3204 is to fold once Jake has seen FIX-3212's list. The epic's D8 and ER-11 still say per principal; their amendment is
its own small epic-spec PR, opened now, not at wrap.

<a name="decided-not-asked"></a>
## Decided, not asked

- **Which leg waits on which open child.** The run pins its commit only after all of them merge;
  until then the legs below have nothing to grade:

  | Open child (PR) | Leg and signal | What it adds to the run |
  |---|---|---|
  | FIX-3203 (#6400) | a · `a:fill` | The fill's stylesheet applies, read as computed style |
  | FIX-3205 (#6396) | a · `a:link` | A linked folder `settings.json` is refused |
  | FIX-3212 (FIX-3204 to fold in; #6399 paused), FIX-3230 | d · `d:app-key` | On a multi-principal host, generators and evaluators both use the install's key; two apps on one install share it |
  | FIX-3198 (#6403, spec) | d · gate rule; item 3 | Leg d takes only its gate rule: loopback, so no sign-in. Its own goal joins item 3 |
  | FIX-3209 (none yet) | the repository check | The spelling test fails on a violation outside `core` in CI; the run already runs it uncached |

  FIX-3206 duplicates FIX-3205 and does not block this issue; closing it is the coordinator's.
- **Leg d tests data isolation for the principals the host is given, not sign-in.** The test
  app's own resolver names each caller from a fixture credential, never the request body.
  Isolation and key selection run in the real host and kit code (`principalFolder`, the scopes,
  the data directories, the model resolver); apps supply resolvers, and FIX-3198 adds none. The credential and the resolver are test-only fixtures in leg d's app, not a
  product sign-in mechanism: FIX-3198 decides the real shape. The only thing leg d takes from
  FIX-3198 is its gate rule: leg d runs on loopback, so it has no sign-in. If FIX-3198 changes that
  rule, the check is stale and gets updated. This plan chooses no sign-in shape. Two hard requirements hold. The fixture can name two orgs, so copying
  `a-ui-slot-fill-draws`'s cookie, which stamps one org on every caller, is explicitly not
  allowed here: it cannot name the org-only pair. The identity never comes from the request body
  (BP-031).
- **Leg d's key is read at a local OpenAI-compatible endpoint**, set through the host's launch
  environment (the operator's choice, unrestricted under D7). No model is called; the signal is
  the key each request carries.
- **The repository check runs uncached** (`vitest run` in `core`, or `turbo --force`), so a
  cached pass can't stand in for it (FIX-3209). It runs once per run, and both the repository check and
  `run-files-stay-out-of-git` leg d read that one result.
- **Item 3 may be one runner.** The child re-runs can be spawned from one script, the way
  `goals/attachments/closure/run.mts` runs its parts; item 1 stays one composed goal.
- **Every finding becomes a child of FIX-3165 that blocks this issue**, filed through
  `issue-manager`; none is deferred to another epic.
- **Blocks relations.** FIX-3169, 3176, 3177, 3178, 3179, 3180, 3181, 3189, 3191, 3198, 3203,
  3205, 3209 and 3212 block this issue, and FIX-3204 until it closes in favour of FIX-3212
  (written 2026-12-12 with this spec). FIX-3189 and 3191 were merged before it, and the run
  re-runs their goals in item 3.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Re-run only the children's goals | Each passes alone on its own fixture; nothing runs the stylesheet, the linked file, the app's key on a shared host and the folder on one app |
| Leg c on a fixture app | Teammates is the real app that runs coding work, and its harness is already scripted |
| Wait for FIX-3198 before writing leg d | Blocked-by gates the run, not the plan; leg d names the dependency instead |

## Analysis

2026-12-12, on the drafted spec, by the author: this worker could not dispatch a fresh analyst,
so the review round is the first outside read. Verdict: right approach. Reuse: the one Adds item composes the
`note-app` fixture and the Teammates goal's scripted harness, and is new only in running them on
one commit and one host. Watermark: `main` at `bf9d4f17ba`.

## How it got here

- **Draft** — the epic's QA plan, written while FIX-3198, 3203, 3204, 3205 and 3209 are open: one
  new goal for legs a, c and d, Teammates' own goal for leg b, a control per leg because today's
  `main` already passes leg b, and leg d's sign-in left to FIX-3198.
- **Review (#6409)** — Codex clean on `65a17de`. Gitar's one optional finding: the blockers are
  now named one by one, FIX-3189 and 3191 included.
- **Direction approved by the EM under Jake's delegation (2026-12-12): no one-way door.**
- **Owner decision (Jake, 2026-12-12, now keys per install, 2026-12-13)** — leg d drops its per-principal
  key check for `d:app-key`, whose control is `user-file-layer` (it was `principal-key-file`): a
  different key in alice's user-scope `.env` and in `~/.flow-state/.env`, which the install's key
  must still win over. The control patches the kit's host
  path, not fixture code. Leg d then points at
  FIX-3212, and the D8 and ER-11 amendment moves to its own epic-spec PR (Architect's coherence check).
- **Cursor's security review (2026-12-12)** — no two callers differed by org alone: leg d gains a
  fourth caller and the `no-org-segment` control; its test-only resolver names two orgs.

**Open: none.**
