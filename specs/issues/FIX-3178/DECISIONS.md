# FIX-3178 · Decisions

[Spec](SPEC.md) · **Decisions**

Epic D4 and ER-6 decide that a UI slot is an ordinary keyed slot, reached through a view, with one
bundler. One call is this issue's.

## The tree

```mermaid
flowchart TD
  I["FIX-3178"] --> D1["D1 · built at start, imported after the view, in parallel"]
  D1 -.->|"rejected · an installed app has no page build"| X1["bundled into the page build"]
  I --> E["epic D4 · an ordinary keyed slot"]
  E -.->|"rejected in the epic"| X2["slot.ui and a kit client runtime"]
```

<a name="d1"></a>
## D1 · A fill is built when the server starts and imported by `UiSlot` after the view that lists it resolves, every fill at once

| | |
|---|---|
| **Instead of** | Bundling every fill into the app's page build |
| **Because** | An installed app (`npx @flow-state-dev/teammates`) ships a built page and has no build step, so a plugin added later could never draw. A view read is how every byte reaches a client (FIX-2618 ER-1, ER-2) |
| **Locks in** | `UiSlot` draws a placeholder, reads the view, then starts a dynamic `import()` for every fill in parallel; one slow fill holds none of the others. A fill can't run before the page's providers mount. Each fill's URL carries its content hash, so a rebuilt fill is never served from cache |

![D1, when a plugin's piece of the screen reaches the page: built at start and imported after the view, chosen, beside bundled into the page build. Decides it: adding a plugin needs a restart, not a rebuild. Price: fills draw one view read late](figures/d1-fill-loading.svg)

It comes down to adding a plugin: an installed app can restart, but it can't rebuild its page.

**What would change my mind:** a fill that must run before the page's providers mount (the epic's D4 condition).

## Decided, not asked

- **Two fills with one key are refused at install, naming both**: `slot.keyed`'s policy,
  unchanged. Replacing a fill on purpose is `kit.without(slot, key)` and a new fill.
- **Host libraries reach a fill through the page's global module table**, as #6285 does
  (`KIT_RUNTIME_GLOBAL` keyed by module name, set before any fill loads). `HOST_LIBRARIES` is the
  one list the bundler leaves external and the page fills: React, React DOM, `react/jsx-runtime`,
  zod and `@flow-state-dev/*`. A fill's own files and any other package bundle in.
- **`bundleEntry` never throws for the entry's own code** (the contract); a failed build is a
  `{ ok: false, error }` the view lists, and `UiSlot` draws that error in the fill's place. An
  error boundary around each fill catches a throw at render.
- **The renderers slot is declared by `itemRenderers`, a kit `@flow-state-dev/app/kit` exports**,
  which an app installs to take renderer fills. It is keyed by registry path (`message`,
  `data:<dataType>`, `container:<component>`, `component:<name>`); its resolved value is a
  `RendererRegistry`. An app's own `renderers` prop merges over it, so the app keeps the last word.
  Until a renderer fill has loaded, `resolveRenderer`'s built-in fallback draws the item, and the
  fill takes over when its import resolves.
- **The host calls one build function**: `./host` exports `buildUiFills(kits, outDir, { root?, fill? })`,
  which runs `bundleEntry` for every UI slot fill and returns the rows the view lists. The third
  argument is what `createFlowState` is given: `root`, which a relative `entry` reads against, and
  the app's own `fill`. FIX-3181 moves the host
  out of fsdev and merges first; this issue adds the `buildUiFills` call to the moved host's start
  order (FIX-3181 names the step).
- **Fills register in code** (`contributes`) until FIX-3166's `files` lands; then a plugin's
  `ui/` files are fills with no code.

## Implementer notes

- **Slot keys for the page** (review N8): `<UiSlot kit="my-app" slot="panels">` takes strings,
  since the page can't import server-side kit code. Export each kit's slot-key strings from a
  module the page can import, so a typo fails at build time.

## Paid after merge: a fill's stylesheet (FIX-3203)

The SPEC's debt line ("`UiSlot` loads a fill's module only") is paid by
[FIX-3203](https://linear.app/fixpoint-labs/issue/FIX-3203), a bug with no spec of its own. Its
engineering calls, each an EM call checked against the epic's D4 and ER-6 (a fill's bytes reach the
page through the view's addresses; one bundler, its build unchanged):

- **The view lists the stylesheet beside the module** (EM call). A built fill's listing gains an
  optional `css`, its stylesheet's address, with the module's build hash. The listing's shape is the
  host's and the page's own contract, exported from no subpath, so the change stays inside the
  package. Nothing new is built or served: `bundleEntry` already wrote the file, and the fills route
  already answered `.css` to the caller the view admits.
- **A fill draws once its stylesheet has loaded** (EM call). `UiSlot` links the stylesheet into the
  page's head as the page's user, as it imports the module, and waits for both. A fill drawn before
  its styles would flash unstyled. A stylesheet that doesn't load is the fill's error in its place,
  as a module that doesn't load is: a fill that renders unstyled with no error is the bug's symptom.
- **One cache key per fill, the module's address** (EM call). The stylesheet shares the module's
  build hash, so a new stylesheet always arrives at a new module address.
- **One link per stylesheet address** (EM call, from review). `loadFillStylesheet` keeps each
  address's load, so a fill loaded again (a slot switched A, B, A, which drops A's module from the
  cache) reuses A's link instead of adding a later one that would reorder the cascade. A link that
  fails is dropped, so a later request links it afresh.
- **One stylesheet per fill, by the build** (settled in review with a test). `bundleEntry` builds one
  entry with no code splitting, so esbuild puts every stylesheet a fill reaches (its own, another
  module's, a package's) into one `<entry>.css`. Turning splitting on would break this, and
  `build-ui-fills.test.ts` fails if it does.
- **Not paid: a forgotten fill's stylesheet stays linked** (EM call, debt). When the host restarts
  with a rebuilt fill, the page links the new stylesheet and keeps the old one until the page
  reloads. The new link comes later in the head, so its rules win at equal specificity. Removing the
  old link would unstyle another `UiSlot` on the page still drawing that build.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Import maps (`<script type="importmap">`) for host libraries | Needs the map before the page's own modules; the global table works after load and is #6285's tested path |
| Module Federation | A bundler-specific runtime for what one esbuild call and a global do |
| Fill as an iframe | Isolation the epic didn't ask for; loses the page's theme and React context |

## Analysis

2026-12-10 · watermark 2026-12-10 · run over the spec set. **Right approach.** Reuse: `bundleEntry`
and `UiSlot` extend #6285's working code; the value schema composes `slot.keyed`. Prior art: VS
Code webviews and Backstage plugins both load contributions at run time, not build time.
Recorded: #6285 never merged, so its code is read from its branch, not `main`.

## How it got here

- **Draft** — framed as #6285's kit screens generalised to an ordinary slot; fills load in
  parallel after the view (the coordinator's EM note); renderers fold in as a slot.
- **Round 1** — the renderers slot got a declaring kit (`itemRenderers`) and a draw-before-load
  rule; the host's one build call (`buildUiFills`) and the merge order with FIX-3181 were named.
