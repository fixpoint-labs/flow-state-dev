---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
---

Hooks: define a point, declare it in any block, fill it from the block's config (FIX-3133).

- **`defineHook({ name, inputSchema })`** makes a point. Exported from `@flow-state-dev/core` and the new `@flow-state-dev/core/hooks` subpath.
- **A sequencer declares a point with `.hook(h, options?)`.** The step raises the point with the running value and passes the value on; each fill runs as a tap (its output is dropped).
- **A handler declares points with `declares: [h | { hook: h, ...options }]`** and raises one mid-execute with `await ctx.hook(h, value)`. Raising a point the handler does not declare throws.
- **Any block fills the points it declares with `hooks: { [name]: [block, ...] }`**, an ordered list. A fill for a point the block does not declare, and two different hooks with one name, are refused as the flow is built.
- **The declaration decides how a point runs, never a fill.** By default each fill is waited for in order and a failure fails the step, as `.tap()` does. `alongside: true` runs the fills as side-chain work that drains before the request ends. `rescue: "report"` logs a failed fill as one `warn` on the request's logger (naming the point and the fill) and runs the next; `rescue: [handlers]` uses `.rescue()`'s handlers.
- The raised value is checked against the hook's `inputSchema`.
- **`BlockContext` has a new required member, `hook`.** A block's context gets it from the runtime; a hand-written mock context typed as `BlockContext` needs one (for example `hook: async () => undefined`) to typecheck.

```ts
const reviewed = defineHook({ name: "reviewed", inputSchema: reviewSchema });
sequencer({ name: "review", hooks: { reviewed: [notify] } }).step(judge).hook(reviewed);
handler({ name: "settle", declares: [reviewed], execute: async (r, ctx) => { await ctx.hook(reviewed, r) } });
```

Docs: at release, packages/core/README.md is to name `defineHook`, `.hook()`, `declares`, `ctx.hook()`, the `hooks` config and the `@flow-state-dev/core/hooks` subpath (not edited in this PR; `/release-docs` writes it). The epic's story lands with the rest of FIX-3133 (a *Hooks* concept page after *Composition* and a reference page after *Flows*; the sequencer methods and blocks reference pages gain `.hook()`, `declares`, `ctx.hook()` and `hooks`).
