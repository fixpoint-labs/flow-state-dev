# FIX-3453 · POCs

Throwaway evidence for the [spec](../SPEC.md). Nothing here ships. All runs 2026-12-30, on Linux.

## Codex · `pnpm exec tsx specs/issues/FIX-3453/poc/codex-hook/hook.mts`

No key and no model. The real Codex 0.164.0, the version we pin, against a local stand-in that records what the model is sent.

| Run | Warning reached the model | The checkout's own hook ran |
|---|---|---|
| a command · a command that fails (`CASE=failing`) · an MCP tool (`CASE=mcp`) | **Yes**, each | No |
| 60,000 lines of output (`CASE=long`) | **Yes**. Our hook and the model got the same cut text, about 10,000 characters | No |
| `CONTROL=no-hash`: our hook, not vouched for | No | No |
| `CONTROL=wrong-hash`: vouched for by another hook's hash | No | No |
| `HOOK=inline`: the hook's code is in the command Codex fingerprints | **Yes** | No |

A run that writes over our hook, from Codex's sandbox (`CASE=overwrite SANDBOX=workspace-write`). Found by a security
review of this spec, then run here:

| Our hook is | The next command ran |
|---|---|
| a file in the temp folder, which the sandbox may write | **The replacement**, still trusted. The fingerprint covers the command, not the file it names |
| in the command itself (`HOOK=inline`) | Our hook. The warning arrived |

Whether Codex's own search reads live pages, from the search tool it asked the model for (`SANDBOX`, `SEARCH`):

| | not set | `cached` | `disabled` |
|---|---|---|---|
| full access | live | **live** | no search |
| `workspace-write` | saved copy | saved copy | not run |

The checkout was one Codex trusts, and it brought a hook. Codex listed that hook as untrusted in every run.

## Cursor · `pnpm exec tsx specs/issues/FIX-3453/poc/cursor-hook/hook.mts`

Real runs on a Cursor account (`CURSOR_API_KEY`), `@cursor/sdk` 1.0.40, the version we pin. The hook adds a random tag
that only it knows.

| Run | Hook fired | The model named the tag | The checkout's or the user's own hook ran |
|---|---|---|---|
| a command · a command that fails · an MCP tool · a subagent's command | Yes | **Yes**, each | No |
| 80,000 lines of output (`CASE=long`) | Yes, with all of it | **Yes** | No |
| web fetch, then web search (`CASE=web`) | **No** | No | No |
| `HOOK=inline`: a command, with the hook's code in the hook's own command | Yes | **Yes** | No |
| `CONTROL=not-loaded`: the hook file is there and Cursor loads no settings | No | No | No |

- Version 1.7.0, the newest, gave the same answers for a command and for the web tools (`SDK=<path>`).
- The hook also fired when the session started, before any tool, so a run can tell that it loaded.
- Each tag the model named was also in Cursor's own record of the run, so a check can read it there instead of asking.
- `echo $HOME` printed the user's home, so commands don't see the private folder our hook is loaded from.
- Continuing an agent whose first turn had no hook also worked: it remembered that turn and got the tag. Run by hand, not kept here.
