# FIX-3529 · Decisions

[Spec](SPEC.md) · **Decisions**

| # | Decision | Chosen | Lost | Locks in |
|---|---|---|---|---|
| D1 | Where set / not set is read | Once at start, with `harnessEnv`, the same read `codingAgents` hands runs | A live read of `process.env` on every view poll | The row states what runs actually get. A key added since start shows as it was until a restart, which every Settings change already waits for |
| D2 | Which names get a state | Only the names the server started with | A lookup for any name the page types | No route that tells a page whether an arbitrary variable exists on the server |
| D3 | Where the row lives | Settings → Coding, beside setup and checks | Accounts → Other services | Accounts holds keys by value; this row holds names and never a value, and it is a coding run's setting like the others in Coding |
| D4 | Edit shape | One name per line, the `checks` pattern | Chips with add / remove | Reuses the textarea rows and their save path; the server still trims, dedupes and refuses |

## Notes from review

- The direction gate ran on the same PR as the code: the run that built this had no one to approve a separate spec PR. Review the direction first.
