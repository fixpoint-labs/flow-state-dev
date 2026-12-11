---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/orchestration": minor
---

A hook is placed as a block (FIX-3196). Place a point with the verbs any block uses, `.tap(h.block)`, `.sideChain(h.block)` or `.step(h.block)`, or with `h.handler({ execute(input, ctx, { fills, hook }) })` for a placement that decides; `hook(fill, value)` runs one of the placement's fills as a traced child of the hook block. Fills still come from the placing block's `hooks` config, then its `uses` capabilities, then kits, in that order; `.at(name)` now names the hook block (`h.block.as({ name })`, or `name` on `.handler()`).

- **`outputSchema` on `defineHook`.** A hook whose fills answer: every fill's output is checked against it, and `h.block` returns its one fill's answer, or `outputSchema.parse({})` when nothing fills it. Two fills on that default block, or none with a schema that can't parse `{}`, are refused as the flow is built.
- **A failed fill** writes one `warn` to the request's logger and its own trace node shows failed. With several fills the rest still run and the hook block succeeds; with one, the hook block fails, and `.rescue()` on the step recovers it.
- **Removed, each refused by name:** a sequencer's `.hook()` and its `alongside` and `rescue` options, a handler's `declares`, `ctx.hook()`, and the `HookDeclarationOptions`, `HookRescue` and `HookDeclarationInput` types. Move `.hook(h)` to `.tap(h.block)`, `.hook(h, { alongside: true })` to `.sideChain(h.block)`, and a handler that called `ctx.hook(h, value)` to `h.handler()`.
- **New types** on `@flow-state-dev/core` (and `/hooks`): `HookDefinition` (now with `outputSchema`, `block` and `handler`), `HookInput`, `HookPoint` (a hook's identity and schemas, as a kit's `HookSlotFill` carries it), `HookBlock`, `HookPlacement` (the `{ fills, hook }` an `execute` gets), `HookAnswer`, `HookHandlerConfig` and `HookHandlerBuilder`.
- Workforce's `answerStarted` fills follow the default rule: with several fills, one that throws is logged and no longer fails the turn. A request suspended before this change runs its hook fills again on resume.

Docs: packages/core/README.md gains the hook types above. The hooks page (FIX-3133's, written at release) describes placing a hook as a block, `h.handler()`, `outputSchema` and the failure rule; the Capabilities reference's `hooks` preset field says "places" for "declares".
