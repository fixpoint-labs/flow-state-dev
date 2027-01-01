# FIX-3529 · Decisions

[Spec](SPEC.md) · **Decisions**

| # | Decision | Chosen | Lost | Locks in |
|---|---|---|---|---|
| D1 | Where set / not set is read | `passedKeys`, beside `codingAgents`, read live on each view poll with the same `harnessEnv` read that hands runs their keys, so it answers with coding off too (FIX-3532). It matches what runs were handed because the app kit's `applyKeys` sets saved keys into the environment only at start | Reading inside `codingAgents`, which snapshots at start but gives no answer with coding off; a start-time snapshot in `host.mts`, which the configuration's line cap has no room for and which buys nothing while nothing writes a passed name into the environment after start | The row states what runs actually get. A key added since start shows as it was until a restart, which every Settings change already waits for. If anything ever sets a passed name after start, the row would read ahead of the runs |
| D2 | Which names get a state | Only the names the server started with | A lookup for any name the page types | No route that tells a page whether an arbitrary variable exists on the server |
| D3 | Where the row lives | Settings → Coding, beside setup and checks | Accounts → Other services | Accounts holds keys by value; this row holds names and never a value, and it is a coding run's setting like the others in Coding |
| D4 | Edit shape | One name per line, the `checks` pattern | Chips with add / remove | Reuses the textarea rows and their save path; the server still trims, dedupes and refuses |

## Notes from review

- The direction gate ran on the same PR as the code: the run that built this had no one to approve a separate spec PR. Review the direction first.
