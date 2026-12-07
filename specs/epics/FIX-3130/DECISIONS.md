# FIX-3130 · Decisions

[Spec](SPEC.md) · **Decisions**

The calls above any single child: what was chosen, what lost, and what each locks in for the
three children and the closure. The direction is the owner's, settled on 2026-12-07 and listed
under *Decided in review*. D1 to D4 are engineering calls made inside it.

## The tree

```mermaid
flowchart TD
  E["FIX-3130"] --> D1["D1 · three children and a closure, one door each"]
  D1 -.->|"rejected"| X1["six issues, one per step of the sketch"]
  E --> D2["D2 · a capability's fill lands on the nearest declaring block"]
  D2 -.->|"rejected"| X2["only on the block whose uses carries it"]
  E --> D3["D3 · request finished runs once, after the final drain"]
  D3 -.->|"rejected"| X3["keep onFinished before the drain, spend on its own entry"]
  E --> D4["D4 · hooks fills, declares declares"]
```

<a name="d1"></a>
## D1 · Three children and a closure: one door each, proved by the migration that needs it

| | |
|---|---|
| **Instead of** | Six issues, one per step of the design sketch's order · or one issue for the lot |
| **Because** | A door with no user is speculative. Each child adds one way to fill and moves the job that needs that way: block config takes the lifecycle points, a capability takes memory, a kit takes the board and request end, because only the kit reaches every worker flow ([FIX-2145](../../issues/FIX-2145/DECISIONS.md#decided-not-asked)'s guarantee). The sketch's stream-observer and coordinator steps are out of scope; its handler step is folded into FIX-3133, which the task-settled point needs |
| **Locks in** | FIX-3133 is the largest child and may ship as stacked PRs. A collapse trigger: a child whose spec finds no decision of its own folds into FIX-3133 |

**What would change my mind:** FIX-3133's spec finding the mechanism can't land without one of
the migrations. Then that migration moves into it.

![D1: three children and a closure, one door each, chosen, beside six issues, one per step of the sketch. Decides it: a door is proved by the job that needs it. Price: FIX-3133 is large. Flips if the mechanism cannot land without a migration](figures/d1-division.svg)

It comes down to proof: each door ships with the job that needs it, or it waits.

<a name="d2"></a>
## D2 · A capability's fill lands on the nearest block, at or above it, that declares the hook

| | |
|---|---|
| **Instead of** | Only on the block whose `uses` carries the capability, refused otherwise |
| **Because** | Memory sits in the agent generator's `uses`; `afterAnswer` is declared by the `agent-run` sequencer around it. Refusing would make every app list memory twice, once per block: the two-halves wiring this epic exists to delete. Resources already bubble up through sequencers the same way |
| **Locks in** | A capability's fill reaches the nearest enclosing declaration; one that reaches none is refused at build. One capability reaching one declaration twice fills it once (ER-4) |

**What would change my mind:** an author surprised in practice, a fill running on a point they
never saw. Then the declaring block lists the capability itself.

![D2: nearest declaring block, chosen, beside the consuming block only. Decides it: memory is listed once. Price: a fill can land on an enclosing block. Flips if authors are surprised by where a fill runs](figures/d2-nearest-declaration.svg)

It comes down to memory: listed once, or twice in every app.

<a name="d3"></a>
## D3 · `request finished` runs once, after the request's final drain, and sees what it spent

| | |
|---|---|
| **Instead of** | Keep `request.onFinished` before the drain, and leave spend and the routine seed on a framework-only entry |
| **Because** | Spend is whole only once side chains have drained. Two *finished* points, one public and early, one private and late, is the single-owner sprawl again. The request-end list stays framework-only; the point runs as one entry on it, as `SESSION_REQUEST_END_HOOK` does today |
| **Locks in** | The two `onFinished` users, Kitchen Sink's bash cleanup and the harness manager's turn end, run after the drain. A throwing fill fails the request, as a request-end verdict does. FIX-3133 drains what its fills queue |

![D3: one finished point after the drain, chosen, beside today's early onFinished plus a private late entry. Decides it: spend is whole only after the drain. Price: existing onFinished users move later. Flips if a finished user must run before the drain](figures/d3-finished-after-drain.svg)

It comes down to spend: it is whole only after the drain.

<a name="d4"></a>
## D4 · `hooks` fills a block's hooks, `declares` lists a handler's; *fill* is the kit's word

An engineering call, not on the sign-off. `hooks` is what most people write (a factory option,
a capability preset, a slot: `<kit>.slots.hooks.<name>`), so it gets the short word; a handler's
config lists its points under `declares`; a sequencer uses `.hook(h)`. A *fill* is a block put on
a hook, the same verb kits use for slots. Points are camelCase names (`afterAnswer`,
`taskSettled`, `userTurn`). FIX-3133's PR adds the glossary's **Hook** entry, saying what it
is not: a React hook, a view, a kit's `onStarted`, or the internal request-end list's type.
**If wrong:** a rename before release.

## Who owns what

![Who owns what: six rules across FIX-3133, FIX-3134, FIX-3135 and the closure FIX-3136; each rule has one owner](figures/ownership.svg)

Each rule has one owner. A *uses* cell is a place a child must not decide again.

| # | Rule every child obeys | Owner | Checked at |
|---|---|---|---|
| ER-1 | One registry. A hook is defined once, by `defineHook`, with its input schema; a second definition of a name is refused. A fill for an undefined hook is refused at build; a call to one raises | FIX-3133 | FIX-3134's and FIX-3135's spec review |
| ER-2 | One fill order: the block's own config, then capabilities in `uses` order, then kit fills in install order, the app's last. Every source resolves when the flow is built | FIX-3133 defines · 3134, 3135 add their source | Cross-spec review |
| ER-3 | The declaration fixes how a point runs (wait, or alongside) and what a failure does (rescued and reported, fails the step, fails the request); a fill never chooses. Fills are taps: their output is dropped | FIX-3133 | Every child's spec review |
| ER-4 | A capability's fill lands on the nearest declaring block at or above it; reaching one declaration twice fills it once ([D2](#d2)) | FIX-3134 | FIX-3134's goal check |
| ER-5 | A kit reaches only declared points; `.at(name)` names a declaring block, and a target matching none is refused at build | FIX-3135 | FIX-3135's goal check |
| ER-6 | A deleted option is refused by name, never aliased (BP-034). No child adds a single-owner callback or option where a hook would do | FIX-3136 counts · every child obeys | The closure's count |

## Coordination seams

| Seam | Between | Rule |
|---|---|---|
| The fill resolver in core | FIX-3133, 3134, 3135 | FIX-3133 owns it; each later child adds one source in its ER-2 position and re-orders nothing |
| `agent-worker-flow.ts` | FIX-3134, 3135 | FIX-3134 declares the answer points on `agent-run`; FIX-3135 declares `userTurn` on the user door. The second to land rebases; neither moves the other's |
| Teammates' host (`labs/teammates/host.mts`) | FIX-3134, [FIX-3025](https://linear.app/fixpoint-labs/issue/FIX-3025) | FIX-3134 changes the host wherever `main` has it when its implementation PR opens. If FIX-3025's split PR is open then, FIX-3134 waits for it to merge and rebases. It never edits both copies |
| The board's failure report | FIX-3135, [FIX-3118](https://linear.app/fixpoint-labs/issue/FIX-3118) | FIX-3135 turns the report into one Workforce fill on `taskSettled`. FIX-3118, when it resumes, moves that fill into its kit. FIX-3135 extracts nothing |
| Contributor docs | FIX-3133, 3134, 3135 | FIX-3133 writes the hooks section in `docs/architecture/` and deletes `internal-execution-seams.md`; the others link to it from `capabilities.md` and `kits.md` |

## Decided in review, recorded so no child reopens them

- **The owner's direction, 2026-12-07.** `defineHook({ name, inputSchema })` registers; fills
  resolve at build. Any block declares: `.hook()` in a sequencer, `ctx.hook()` in a handler,
  generator hooks built into its loop. Three ways to fill: factory config, a capability preset,
  kit slots with optional targeting by name. Taps only, no pipe kind. No `.with()` on blocks.
  The issue's out-of-scope list stands.
- **Block callbacks become hooks that take blocks.** In the epic issue's scope; two users move.
- **The request-end list does not become a hook**, and decision gates stay out (tool approval).
- **Hooks inside the generator loop are out of scope.** The generator's own `completed` and
  `errored` block points are FIX-3133's; its loop gains none here.
- **Flows take no `uses`.** A flow's request points are filled by its config or a kit.
- **Tool observers are deleted, not migrated.** No user outside core.

## What the end-state POC showed

None built. The premise that could break the division is D2, and FIX-3134's goal check measures
it directly: memory listed once, capture on, in all three apps.

<a name="analysis"></a>
## Analysis

**2026-12-07 · Right approach, with changes.** Run by the author, not a fresh agent: this
dispatch had no sub-agent tool. The coordinator should re-run it fresh before the gate.

1. **Reuse** — kit slots and capability presets are **extended**; `.hook()` is composed from
   `.tap()` and `.sideChain()`; the registry is **genuinely new**. Searched the
   [mechanism list](../../../docs/mechanisms/mechanisms.yaml): no row attaches a list of blocks to a point.
2. **Prior art** — [Tapable](https://github.com/webpack/tapable) defines each hook once with its
   arguments and keeps taps apart from waterfalls (our pipe, later);
   [Fastify](https://fastify.dev/docs/latest/Reference/Hooks/) scopes hooks to a plugin and its
   children, close to D2. Links from memory; no web search.
3. **Other shapes** — the six-step order as six issues; no alternative division passed D1's
   proof test. Next-variant test: a new point copies one `defineHook` line and one declaration.
4. **New factors** — FIX-3025's split and FIX-3118 on hold, both seams.
5. **Necessity** — earns its place on what it deletes; the smaller goal leaves two ways to attach.
6. **Ergonomics** — three concepts for the common case: define, declare, fill. Folded: request
   end moved to FIX-3135, since only a kit reaches every worker flow. Recorded: *hook* still
   names two framework-only things (*Leaves*).
7. **Concerns** — FIX-3133's size (D1's lock-in).

## How it got here

- **Drafted (Dec 7).** From the owner's hooks sketch and the epic issue, on `main` at c66a33f0.
  Every anchor in the issue re-read against the code. Closure FIX-3136 filed with the set.

**Open: none.**
