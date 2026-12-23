---
"@flow-state-dev/core": patch
---

`ctx.fns` is now built for every block, not only the root action block. A block that declared `uses: [mixin]` on a nested handler, sequencer/router step, or tool previously saw an empty `ctx.fns` — the accessors were only constructed by the server's `executeBlock`, which wraps the root block, while nested blocks run through core's block-run path. Core now builds each block's `ctx.fns.<name>` accessors from its own resolved mixins as it runs, additively and skip-by-name: an accessor an ancestor already built is inherited untouched, and a block only constructs the mixins it adds. A block reaches the mixins it asked for regardless of nesting depth, matching how `uses`-declared resources already resolve.
