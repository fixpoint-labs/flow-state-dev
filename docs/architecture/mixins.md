# Mixins

A mixin is a reusable bundle of block-config surface — resources, state
schemas, context entries, tools, helper fns, and (since FIX-589) generator-only
singletons. Blocks list mixins in their `uses` slot; the framework merges
each mixin's contributions into the consuming block's effective config.

This page documents the surface a mixin can contribute, the precedence
rules when multiple mixins (or block-level settings) provide the same
field, and the constraints on dynamic `uses` entries.

## What mixins can contribute

`PresetDef` is the union of all fields a mixin preset may declare. The
top-level `MixinConfig` shares most of the same fields (always-on); the
`presets` map carries opt-in/opt-out bundles.

A consumer configures a mixin with one verb, `.with({...})`: one flat bag
whose preset-named keys turn presets on or off (or reshape them with a function)
and whose other keys are the open config value (see *Open config resolver*
below). `mixin.with({ tools: false })` turns a preset off;
`skills.with({ allowed: ["research"], dynamicActivation: true })` sets config
and turns a preset on in the same call. A chained `.with()` composes preset
toggles per key (`mixin.with({ a: false }).with({ b: false })` leaves both off)
and replaces config whole when it carries config. A key that names neither a preset nor a
config field throws at the call site, and a preset name that collides with a
config field name is a `defineMixin` error, so the routing is never
ambiguous.

| Field | Block kinds | Merge semantics |
|---|---|---|
| `resources` | all | Map merged; same accessor + same ref dedupes; different ref at same accessor errors at build time |
| `sessionStateSchema`, `requestStateSchema`, `userStateSchema`, `orgStateSchema` | all (per scope) | `z.object().extend()` semantics (last contributor wins on overlapping keys) |
| `sequencerStateSchema` | sequencer only | Same as above; non-sequencer consumer is a build-time error |
| `targetStateSchemas` | all | Map merged with same-ref dedup |
| `context` | generator only | Entries appended; tag-name aggregation collapses contributions to the same key inside one XML tag |
| `tools` | generator only | Arrays appended at runtime — **but fenced**: dropped when the consuming block declares `tools:` (see *The tools fence* below) |
| `controlTools` | generator only | Arrays appended at runtime; **never fenced** |
| `model` | generator only | **Singleton**, last-wins among mixins; block-level setting wins over mixin |
| `providerOptions` | generator only | Singleton, last-wins; block-level wins |
| `caching` | generator only | Singleton, last-wins; block-level wins |
| `fns` | all | Exposed at `ctx.fns.{name}` with TypeScript inference |
| `hooks` | all | Fills for the hook blocks the consuming block places, in `uses` order after the block's own `hooks` config. A fill reaches only a block whose own `uses` lists the mixin and that places the point; any other placement is refused as the flow is built, naming the mixin, the preset and the point. Presets only (a config resolver's `hooks` is refused). See [hooks.md](hooks.md) |

## The tools fence (FIX-1393)

A generator's declared `tools:` is the complete and exclusive set of **catalog**
tools the model may call. It is a runtime boundary, not a convention.

**Declaring the slot raises the fence — not the list being non-empty.**
`tools: []` says "no tools"; omitting `tools:` entirely says nothing about tools
and lets mixin tools through, which is how a block that never mentions
tools still gets them. Both produce an empty resolved list, so the two can only
be told apart from the declaration itself.

Two preset slots, because a mixin contributes two different kinds of thing:

| Slot | What it is | Behind a declared `tools:` |
|---|---|---|
| `tools` | a grant from the app's **catalog** | dropped |
| `controlTools` | a framework **control** the block's own config asked for | kept |

The carve-out is not a loophole. A block holds a control only because it
composed the mixin that carries it — that composition *is* the
declaration — and a control is typically built inside the mixin and never
exported, so no `tools:` list could name it back in. Fencing one would leave a
block advertising a tool in its prompt that it cannot call.

One mixin may declare both, and the two shipped cases do:
`createSkillsLibrary` registers the app catalog through `tools` and its own
skill loader through `controlTools`; `createTaskToolsMixin` contributes a
task board's ten tools entirely as controls. **This is why the exemption is
per-contribution rather than per-mixin** — a mixin-level flag would
free the skills library's whole catalog registration along with its loader.

Mixin catalog tools behind a raised fence are **dropped, not
name-intersected** with the declaration. Intersecting would be dead code: a
mixin tool the block also named arrives through the declaration already,
so the filtered remainder is either an identical instance the resolver's
identity dedupe strips, or a same-name different instance that
`assertUniqueToolNames` rejects. Dropping says the same thing without turning
that second case into a throw.

**`disabledTools` takes tools away by name, controls included.** The fence
decides what a block may hold; a generator's `disabledTools: (input, ctx) =>
string[]` then drops the named tools from the merged list, whoever brought them:
the block, a mixin's catalog tools or controls, `providerTools`, `search`. It is
read once per run, never adds a tool, and warns about a name that matches none.
It may return `{ except: [names] }` instead: every tool but those is off, one
added later included. A preset carries `disabledTools` too, joined with the
block's own, so a mixin can hold every generator it is on to a short list. Two
`except` lists leave on only what both name.
Test: `packages/core/test/generator-disabled-tools.test.ts`.

Canonical test: `packages/core/test/generator-tools-fence.test.ts`, which
observes the list the *model* receives rather than an intermediate resolver
result — the fence's whole claim is about what the model can call.

**A tool registered per instance is not an exemption from this fence.** A
higher layer may register a block for one flow instance only (Workforce does,
from a team worker's own `blocks/` folder). Registration makes the name
resolvable; it does not grant its use. The instance still names the block in
its `tools:`, and what reaches the generator is one declared list. Core is
untouched by per-instance registration, and the fence stays exactly as literal
as it reads above.

Nothing crosses the fence that the worker did not choose. When a Workforce worker
wrote no `tools:` line, the built-in `agent` kind adds to its declaration the
tools of the mixin presets the worker's own file picked and the blocks of
the packages it holds (FIX-1459); a worker that wrote a line gets exactly that
line, and `tools: []` gets nothing. A package's blocks are registered for the
workers that hold it and no others, the way a team worker's own `blocks/` folder is, so
holding a package is the choice and a worker that does not hold one cannot name
its blocks. Presets the kind switches on by
default are not a choice and add nothing. Core sees one declared list either
way and stays exactly as literal as it reads above.

## Generator singletons (model, providerOptions, caching)

Three generator-only singleton slots can be contributed by mixin presets:

```ts
export const tradingDesk = defineMixin({
  name: "tradingDesk",
  presets: {
    default: ["core"],
    core: {
      model: (_, ctx) =>
        ctx.session.state.costPreset === "full" ? "intent/chat" : "intent/utility",
      providerOptions: { openai: { reasoningEffort: "medium" } },
      caching: { enabled: true, breakpoints: "auto" },
    },
  },
});
```

### Precedence

1. **Block-level wins.** A generator that sets `model:` explicitly beats anything its mixins contribute. Same for `providerOptions` and `caching`.
2. **Last-wins among mixins.** Later preset contributions override earlier (matches `extendSchema` for state schemas).
3. **Missing required slot.** If neither the block nor any mixin provides `model`, the generator factory throws at construction time:

   ```
   Generator "trader" requires a model. Set one on the block or via a
   mixin that contributes `model`.
   ```

`providerOptions` and `caching` are optional — missing both is fine.

### Block-kind validation

These three slots are generator-only. A mixin that declares any of them is rejected at merge time if used by a handler, sequencer, or router:

```
Mixin "tradingDesk" preset "core" declares model, but the consuming
block is a handler. model is only valid on generator blocks.
```

Mirrors the existing `tools` / `context` block-kind checks.

### Type-system note

The `model` / `providerOptions` / `caching` fields on `PresetDef` are typed broadly (`ResolvableModel<any, ...>`). TypeScript can't statically know whether a `uses: [mixin]` will be attached to a generator or another block kind, so the runtime check at merge time is the load-bearing safety net.

The framework exports `ResolvableModel`, `ResolvableProviderOptions`, and `ResolvableCachingConfig` from `@flow-state-dev/core` so mixin authors can type their helper fns over the same shapes the generator config expects.

### Mixin schema forwarding (FIX-616)

As of FIX-616, mixin-declared schemas flow into consumer block `ctx` types for static `uses` entries. The forwarded axes (own-state added in FIX-914 PR2):

| Mixin field | Consumer `ctx` slot |
|---|---|
| `sessionStateSchema` | `ctx.session.state` |
| `resources` | `ctx.resources.*` |
| `targetStateSchemas` | `ctx.targets.*` |
| `sequencerStateSchema` | `ctx.sequencer.state` |
| `stateSchema` | `ctx.self.state` |

For most axes the merge intersects mixin contributions with block-own declarations and block-own keys win on collision. **Own-state (`stateSchema`) is the exception**: it merges via `mergeMixinOwnStateWithBlock` with explicit collision detection — a field declared by two sources (two mixins, or a mixin and the block's own `stateSchema`) must be the same schema reference or the build throws, rather than silently letting one side win. This is the same reference-equality rule the sibling `targetStateSchemas`/`resources` merges already use; contributors that legitimately share a field reference one schema constant. Five `Infer*` utilities on `@flow-state-dev/core` drive the computation: `InferMixinSessionState<TUses>`, `InferMixinResources<TUses>`, `InferMixinTargets<TUses>`, `InferMixinSequencerState<TUses>`, `InferMixinOwnState<TUses>`. Own-state inference feeds `TSelfState` on handler/generator/router; sequencer own-state merges at runtime but isn't typed (matching `SequencerCtx`'s untyped `ctx.fns`).

**Top-level schema only.** Every `Infer*` utility reflects the mixin's *top-level* schema declarations (`stateSchema`, `sessionStateSchema`, …). A schema contributed only through a preset or the open-config resolver merges at runtime via `mergeSurfaceInto` but is not reflected in the consumer's `ctx` types — declare the schema at the mixin's top level when you want it typed.

**Direct-only contract.** If mixin A `uses` mixin B, B's schema contributions do NOT flow to blocks that `uses` A. Each mixin exposes only what it directly declares. This matches the precedent established by tRPC, Hono, and Fastify middleware chains — transitive type propagation creates fragile deep inference chains. Mixin authors who want B's schemas visible to consumers must re-declare them on A.

**Dynamic `uses` entries.** Functions in a `uses` array are evaluated at runtime and continue to contribute resources, context, and tools at runtime. They contribute nothing to types — only static `MixinRef` entries are reflected. This is unchanged behavior; FIX-616 adds the static-only forwarding path.

**Escape hatches.** `defineMixin` now accepts four type-only override fields: `sessionStateType`, `resourcesType`, `targetStatesType`, `sequencerStateType` (no underscores). These replace the inferred type on the corresponding axis without changing runtime behavior. Use them when Zod inference is too loose or hits TS2589. Each escape-hatch field requires the corresponding schema to be present — setting one without the schema is a compile error (enforced via a `never`-conditional). The runtime check in `resolve-mixins` (preset-conditional evaluation and dynamic entry resolution) is unchanged and remains the load-bearing safety net.

## Open config resolver (FIX-915)

`defineMixin` accepts a `config: { schema?, resolve }` field. It is a second, open-valued tuning surface beside presets: presets flip predefined bundles on and off, config carries a typed value and lets the mixin's `resolve(config, ctx)` map it onto a `Partial<PresetDef>` surface. That surface merges through the same `mergeSurfaceInto` choke point presets use, so there is no new runtime channel — config is a **build-time transform**, and resolver-emitted tools/context close over the config value at build time. `generator.ts` and the runtime ctx contract are unchanged.

**Where it runs.** `mergeMixins` merges, per mixin, the required surface, then active presets, then (new) `resolveConfigSurface(mixin, { presets, blockKind })`. Config merges *after* presets, so an explicit config value can win over that mixin's own preset defaults; cross-mixin order stays global last-wins. `resolveConfigSurface` parses `schema.safeParse(__config)` (or passes the raw value when schemaless) and calls the resolver, wrapping a throw with the mixin name. The resolver's `ctx.presets` is the set of that mixin's active preset names, so the author owns override-vs-add semantics per setting.

**Config-is-opt-in / the `.default({})` contract.** The resolver runs whenever a used mixin declares `config`. When no config was passed through `.with()`, the value parsed is `undefined` — and a `z.object({...})` rejects `undefined` even with all-optional fields, so a mixin usable without config must declare `z.object({...}).default({})`. A schema that rejects `undefined`, or a schemaless config, makes config mandatory (build-time error). The config half of the `.with()` argument is typed as `z.input` (a `.default()` field is optional at the call site); the resolver param is `z.output`. A non-object config (scalar or array) is passed to `.with()` whole and carries no preset keys.

**Single-hop invariant.** `.with()` routes through one internal `createConfiguredRef(receiver, patch)` that produces a single `Object.create(base)` clone carrying `__presetOverrides` and/or `__config`, copying forward any sibling carrier the receiver already had. So a chained `.with(a).with(b)` ends exactly **one hop** from the base, keeping whichever half `b` leaves out (the half `b` carries replaces the receiver's, it does not merge), and `getBaseMixin` recovers the base with a single `Object.getPrototypeOf` — the predicate is "configured iff `__presetOverrides` or `__config` is an own prop." This is what keeps diamond dedup (by base identity) correct however the ref was built. The return type is polymorphic over `this` so the escape-hatch carriers (and the config argument type) survive chaining.

**Diamond with conflicting config throws.** Presets keep first-wins on a diamond. Config carries values, so two paths reaching the same base that would resolve to *different* configuration silently bake one closure and drop the other — `flattenMixins` throws instead; paths that resolve identically deduplicate. `assertConfigCompatible` compares the value each ref would feed its resolver: the **parsed** config when a schema exists (so omitting a defaulted field, or a bare ref vs `.with({})` on a `.default({})` schema, dedups rather than false-conflicting), falling back to the raw config value when the config is schemaless. For schemaless config a bare ref (a mandatory-config error) and a configured ref resolve differently, so that pairing is a conflict.

**Config on dynamic `uses` is rejected at runtime.** A configured ref returned from a dynamic `(ctx) => MixinRef[]` resolver is only known when the generator evaluates it at request time, and that path resolves presets only. `resolveDynamicMixinSurface` rejects a ref carrying `__config` with a clear runtime error rather than silently dropping its resolver contributions. Full support is deferred.

## Dynamic `uses` entries

`uses` accepts both static `MixinRef` entries and dynamic resolver functions:

```ts
generator({
  uses: [
    tradingDesk.with({ investmentThesis: true }),                    // static
    (ctx) =>                                                            // dynamic
      ctx.session.state.costPreset === "full"
        ? [tradingDesk.with({ phase1Memos: true, phase2Debate: true })]
        : [],
  ] as const,
  // ...
});
```

### Constraint: dynamic entries contribute context, tools and control tools only

Dynamic resolver functions are evaluated at runtime with `ctx`. Resources and state schemas must be flattened at build time, so mixins returned from a dynamic `uses` function **only contribute context entries, tool entries and control-tool entries** (`controlTools`) to the consuming block. Anything else (resources, state schemas, target schemas, singletons) is silently dropped from the dynamic path, except `hooks`: a preset carrying hooks that a dynamic entry has on is refused by name, since fills resolve only when the flow is built.

**Workaround:** declare the resources statically — either via a static `uses` entry that always activates, or directly on the consuming block's `resources:` slot. The trading-desk's phase-3 trader uses both patterns:

```ts
generator({
  uses: [
    tradingDesk.with({ investmentThesis: true }), // brings `memos` resource statically
    (ctx) =>
      ctx.session.state.costPreset === "full"
        ? [tradingDesk.with({ phase1Memos: true, phase2Debate: true })]
        : [],
  ],
  // `p2Contributions` is needed by the dynamic phase2Debate preset's context
  // function but the preset itself activates dynamically, so the resource
  // must be declared statically on the block.
  resources: { p2Contributions: phase2Contributions },
  // ...
});
```

### `as const` on mixed `uses` arrays

When a `uses` array mixes static `MixinRef` entries with dynamic function entries, TypeScript collapses the array to a wide type that fails to satisfy the generator's `uses` parameter. Add `as const` to the array (and to each `tradingDesk.with({...})` call inside) to preserve the tuple shape:

```ts
uses: [
  tradingDesk.with({ investmentThesis: true }),
  (ctx) =>
    ctx.session.state.costPreset === "full"
      ? ([tradingDesk.with({ phase1Memos: true })] as const)
      : ([] as const),
] as const,
```

Pure-static `uses: [mixin1, mixin2]` doesn't need this — TypeScript infers the tuple shape fine. The need shows up only with mixed entries.

## Canonical authority

For full type signatures of `defineMixin`, `PresetDef`, `MixinConfig`, and the merge semantics, see `packages/core/src/mixin/types.ts` and `packages/core/src/mixin/merge.ts`.
