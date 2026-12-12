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
  I --> S["leg d's sign-in · FIX-3198's approved shape"]
  S -.->|"rejected · guesses an unapproved spec"| X3["a sign-in shape chosen here"]
```

The tree carries no decision cards: each edge is a rule the epic or the closure rule already set,
or an engineering call below.

<a name="keys-per-app"></a>
## Decided by the owner: model keys are per app

Jake, 2026-12-12, verbatim: "Not sure where per person/user came from. At most I'd imagine per
org, but for now it can be per app". So leg d asserts that every model call on a multi-principal
host, a generator's and an evaluator's, uses the app's key, and asserts no key per principal.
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
  | FIX-3212 (FIX-3204 to fold in; #6399 paused) | d · `d:app-key` | On a multi-principal host, generators and evaluators both use the app's key |
  | FIX-3198 (#6403, spec) | d · sign-in; item 3 | How leg d's host knows its caller; its own goal joins item 3 |
  | FIX-3209 (none yet) | the repository check | The spelling test fails on a violation outside `core` in CI; the run already runs it uncached |

  FIX-3206 duplicates FIX-3205 and does not block this issue; closing it is the coordinator's.
- **Leg d's sign-in is FIX-3198's, not this plan's.** FIX-3198 is a spec still in review, and as
  drafted it gives a kit app one operator off loopback. Leg d runs on loopback, where an app's own
  resolver still names each caller from a signed credential (below). If the
  approved FIX-3198 changes what a kit app's resolver may do on loopback, leg d takes the
  approved way and the report says so: a stale check, updated, not a finding. This plan chooses
  no sign-in shape.
- **A control per leg, in place of "today's `main`".** The epic named today's `main` as the
  control that must fail. Most children have merged, and leg b's two commands already print
  nothing on `main` (checked on `bf9d4f17ba`), so that control can't fail. Each leg's control
  degrades the one behaviour its signal proves.
- **The epic's control is stale, and this spec replaces it.** FIX-3165's "today's `main`: every
  leg fails" no longer holds; the control per leg above replaces it. The epic's own text is
  amended at wrap.
- **Leg b's control is a real commit.** On `c0aa26a3cf`, the parent of FIX-3169's merge
  (`34a9a647c2`), the first command prints six files and the second matches in five (checked).
- **Leg c runs on Teammates.** It is the one app on the kit that runs coding work, and its goal's
  scripted harness already reaches harness-manager. `run-files-stay-out-of-git` stays the small
  version, re-run in item 3.
- **Leg d has four callers, so each segment has its own pair.** The two `alice`s in one org and
  two tenants test the tenant segment (`user-id-only-paths` must fail on them). A third `alice`,
  in the first one's tenant and another org, tests the org segment (`no-org-segment`, paths keyed
  on tenant and user only, must fail on that pair). Cursor's security review, 2026-12-12.
- **Leg d's resolver reads tenant, org and user from a signed fixture credential.** Copying
  `a-ui-slot-fill-draws`'s cookie, which names only the user and stamps one org on every caller,
  is explicitly not allowed here: it cannot name the org-only pair. If the approved FIX-3198 shape
  cannot name two orgs on loopback, that is a finding, not a stale check.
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
- **Owner decision (Jake, 2026-12-12)** — model keys are per app: leg d drops its per-principal
  key check for `d:app-key`, whose control is `principal-key-file`: a different key in alice's
  user-scope `.env`, which the app's key must still win over. Leg d then points at
  FIX-3212, and the D8 and ER-11 amendment moves to its own epic-spec PR (Architect's coherence check).
- **Cursor's security review (2026-12-12)** — no two callers differed by org alone: leg d gains a
  fourth caller and the `no-org-segment` control, read from a signed credential.

**Open: none.**
