# Best Practices — Blocks & Composition

Situational BPs for handlers, routers, sequencers, and how blocks are factored
and chained. Load this file when writing or refactoring block logic.
See [`../best-practices.md`](../best-practices.md) for the index and universal rules.

---

### BP-011: Handlers must not call blocks internally

- Status: Active
- Date: 2026-04-03 (broadened 2026-05-02 by FIX-503; hook exception moved 2026-12-11 by FIX-3196)
- Scope: Blocks — handlers and composition.
- Rule:
  - A handler block must not instantiate or call any block, of any kind, inside its `execute` body. The one sanctioned exception is a hook's `.handler()` calling `hook(fill, value)`, below.
  - When a block needs another block's output and then acts on it, model it as a sequencer: upstream block as one step, consuming handler as the next.
  - A hook's `.handler()` may call `hook(fill, value)` for a fill in its own `fills`, and nothing else. The child runner runs it as a traced child of the hook block. `hook()` refuses any block not in `fills`, so it never becomes a way to call an arbitrary block. See `docs/architecture/hooks.md`.
  - Enforced at the type level: `BlockDefinition` exposes no `run`; `someBlock.run(input, ctx)` from a handler body is a TypeScript error. First-party substrate utilities that genuinely can't compose via sibling steps use `asRuntime(block).run(input, ctx)` and document the reason inline — the explicit `asRuntime` signs the deviation. Tests drive blocks with `runForTest(block, input, ctx)` from `@flow-state-dev/testing`.
- Why: Calling a block inside a handler bypasses the substrate (streaming, retries, tool loops, observability, checkpoints) and makes the inner block invisible to the runtime.

### BP-012: Use `.tap()` for state-mutation-only blocks — never return input as passthrough

- Status: Active
- Date: 2026-04-08
- Scope: Blocks — state-mutation handlers.
- Rule:
  - When a block only mutates state (session, user, sequencer) and its output carries no information forward, chain it with `.tap()`, not `.step()`.
  - Such handlers must not declare `outputSchema` and must not `return input`.
- Why: `.step()` appends output to the items log; a state-only block has no meaningful output to record there (the mutation is already observable in the state-change log).

### BP-013: Use `connectInput` / `connectOutput` inside the router, not on blocks directly

- Status: Active
- Date: 2026-04-09
- Scope: Routers.
- Rule:
  - When a router selects a block needing input transformation, transform inside the router's `execute` via `connectInput` — return `block.connectInput(() => transformedInput)` (closure over the router's `input`), not a pre-connected definition-time variant.
  - `connectInput` works on all block kinds including sequencers — no wrapper block; the full interface (`.step()`, `.tap()`, …) is preserved.
  - If a selected block's output shape doesn't match the router's output schema, adapt it with `connectOutput` on the block inside `execute`.
  - Pre-connecting at definition time is only for purpose-built reusable adapters whose input contract belongs to the block itself, not to a routing decision.
- Why: Adapting inside the router keeps each block's schema generic and reusable instead of coupling it to one caller's shape.

### BP-014: Handlers must never return input as output

- Status: Active
- Date: 2026-04-10
- Scope: Blocks — handlers.
- Rule:
  - A handler's `execute` must never `return input` verbatim — it pollutes the items log with redundant echoes.
  - No meaningful output → use `.tap()` (BP-012). Transforming input → return the transformation, not the original `input`.
- Why: Items should carry meaningful output (LLM responses, structured results); echoing input duplicates data already present upstream.

### BP-024: Factor with helpers when the body varies; factor with factories when it doesn't

- Status: Active
- Date: 2026-05-23
- Scope: Composition — factoring sibling blocks.
- Rule:
  - **Identity-only** parameterization (body identical, only a key/name/lookup-target varies) → a **factory** that takes the identity and returns the block (e.g. key-driven `markWriting` / `markError`, `defineMemoSetup`).
  - **Scaffolding-only** sharing (body unique per instance — different projection/derivation/side effect) → a **helper function** the body calls into, NOT a factory that takes the body as a callback (e.g. a `publishMemo` helper + plain `handler()` calls).
  - **Shared config, varied body and identity** → `handler.withDefaults({...})` (partially-applied constructor; per-call overrides allowed).
  - Test: does the per-instance variation live in the callback parameter, or in things known at construction time? If the former, use a helper.
- Why: A body-as-callback factory drags generic type-plumbing through the closure; a helper keeps the call site's own typing intact.

### BP-025: Declare and validate sequencer output schemas deliberately

- Status: Active
- Date: 2026-05-23
- Scope: Sequencers — output schemas.
- Rule:
  - Declare `outputSchema` on a sequencer when its composed output is consumed by something that depends on the shape (downstream block, flow action, client renderer). The framework validates the returned value against it on every exit path (tail, `exitIf`, `rescue`).
  - Call `.validate()` at build/setup time on any sequencer that declares `outputSchema` — it catches drift between the declared schema and the chain's inferred tail before the flow runs.
  - Omit `outputSchema` for internal/ephemeral sequencers (scratch pipelines, background fan-out) — there the validation is pure overhead.
  - `.validate()` is a conservative one-level structural check: deep shapes, refinements, brands, and union variants are out of scope, and it no-ops when the tail is erased by `stepAny` / `race` / `stepAll` / `branch`. The runtime gate still catches real mismatches; `.validate()` is the early warning, not the guarantee.
- Why: Declaring the composed-output contract catches drift at the boundary instead of far downstream where a consumer reads a field that isn't there. "Deliberately" is the rule — declare it where a consumer depends on the shape, skip it on scratch pipelines.

### BP-036: Prefer conditional step variants over wrapper sequencers

- Status: Active
- Date: 2026-06-27
- Scope: Blocks — conditional composition.
- Rule:
  - Use `.sideChainIf(condition, connector, block)` — not a wrapper sequencer with `.stepIf` inside `.sideChain()`.
  - Use `.tapIf(condition, block)` — not a gating handler that conditionally calls a block.
  - Use `.stepIf(condition, block)` — not a wrapper sequencer with a `.map` + `.step`.
  - All conditional variants accept an inline connector as a second argument for input adaptation; don't create an intermediate sequencer just to `.map()` before a block.
- Why: Conditional variants keep control flow legible; a wrapper sequencer just to gate one step is indirection that obscures it.

### BP-042: A handler's or action's return is recorded — never return an unbounded payload

- Status: Active
- Date: 2026-10-09 (FIX-1772)
- Scope: Blocks — handler, action and tool return values.
- Rule:
  - A handler or action must not return a payload whose size grows with the data: file bodies, a whole collection or table, a document set, raw API pages. Its return is recorded on its `block_trace`, on the `tool_output` item when it runs as a tool, streamed to every client watching the request, and replayed into the model's history on later turns.
  - Transient bulk data that one step hands the next goes through the sequencer's `.map`. `.map` is an operation, not a block: it records nothing and runs again on resume. Keep it off the sequencer's last step, where its value becomes the sequencer's recorded output.
  - Data meant for a person to read gets a proper read path (a resource the client can read), not an action's return.
  - Never return a secret. Return a handle and resolve it in the step that uses it.
  - `mapModelOutput` is not the fix: it changes what the model is told in the turn that called the tool, not what is recorded.
  - The runtime's record limit (FIX-1772) is a backstop for when this rule is missed, not a budget to spend.
- Why: A return is persisted whole, streamed and replayed into prompts. One action that returned every project file body, for a person to read, put the whole project into the session log and the model's context; nothing downstream used the bodies.
