# POC: Threads with no framework change

Throwaway evidence for [the spec](../../SPEC.md), not production code.

**Question:** can a plugin hold a second conversation with a teammate in its own sheet, with nothing
changed in Teammates or any package?

**Run**, from the repo root, on Node 24. Each script takes under a minute and calls no model:

```bash
cp -r specs/issues/FIX-3371/poc/thread-in-sheet goals/teammates-lab/_poc-threads
pnpm --filter @flow-state-dev/teammates exec vite build
export POC_OUT=/tmp/poc-out
for s in run keys approval; do pnpm tsx goals/teammates-lab/_poc-threads/$s.mts; done
rm -r goals/teammates-lab/_poc-threads
```

`plugin/` is packed and added as a real plugin. `config.mts` is Teammates' own host with a scripted
model. The copy is needed because the host loads the config from inside the workspace.

**Result, 2026-12-22, on `6eb075262`:**

| Checked | Result |
|---|---|
| Composer, streaming, Markdown and Copy in the sheet | Works |
| Main stays the default session, and shows none of the thread | Yes |
| Both answer at once; Stop in the thread stops only the thread | Yes |
| History and draft kept on reopening; history after a server restart | Yes |
| The plugin's thread brief is in every thread turn, and in no main turn | Yes |
| Work passed on: the thread calls `tell` with `{ session: <main> }`, and the main turn it wakes calls `createTask` | The task is on the main board and Tasks tab. The thread files none |
| Another conversation tells main the same words | Reaches main, which files nothing: the brief is given only when the server's `fromSession` is a listed thread. With that check removed, main files it |
| The thread list is kept on the server, by the plugin | Yes |
| Ctrl+. in the thread | Stops the thread, never the main conversation. **The sheet must handle the key itself:** without that it stopped the main one |
| An approval or a question asked in the thread | Answered there. **The sheet must draw its own card:** the page's says only "Waiting for you" |
| `createTask` called in the thread by the scripted model | **Runs.** The brief is only words, and the task isn't on the Tasks tab |
| Sheet still open after a page reload | No, as D2 says |
| Sidebar while a thread waits on you | "Idle" |

**Not tested:** whether a real model follows the two briefs, the reply button (FIX-3365 isn't built),
attachments, phone width. Tool steps are drawn plainly, not as Teammates draws them.
