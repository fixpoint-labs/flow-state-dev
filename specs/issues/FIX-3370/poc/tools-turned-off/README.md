# POC · turn some of a session's tools off, in one place in core

Throwaway. It asks whether one filter in core, with no Workforce or Teammates change, is enough to keep a
teammate's tools out of one session.

**Yes.** Run on `main` at `6eb075262`, in the real Teammates host with a scripted model:

- The session was opened from `@flow-state-dev/client` alone, as a plugin's screen can. Six of Chief of
  Staff's 20 tools were turned off, and its turns were offered the other 14.
- `createTask` was one of the six. A worker's own `tools:` line can't remove that one today.
- The scripted model called `createTask` anyway. The call was refused, and no task was filed.
- The main conversation still had all 20, and filed its task.
- With only `createTask` off, a side session used `tell` to ask its worker's main session for a task. Main
  filed it, and nothing landed on the side session. The model was told what to call, so this doesn't show
  that a real one would create the task when it reads the message.
- With the filter not taking effect, the same call filed a task and the test failed.

`core.patch` is the whole change. It reads the names from the session's `tags`, a stand-in: tags already reach
a running turn, and a new field would have meant changing the stores for a throwaway. It does not show what a
real model does, or a coding harness.

From the repo root, with the packages built:

```bash
npx turbo run build --filter='@flow-state-dev/teammates^...'
git apply specs/issues/FIX-3370/poc/tools-turned-off/core.patch
cp specs/issues/FIX-3370/poc/tools-turned-off/tools-turned-off.ts packages/teammates/test/zz-tools-off.test.ts
(cd packages/teammates && npx vitest run --root . test/zz-tools-off.test.ts)
rm packages/teammates/test/zz-tools-off.test.ts
git apply -R specs/issues/FIX-3370/poc/tools-turned-off/core.patch
```
