# POC · a side conversation can pass work to the conversation it came from

Characterizes `main` (2cc7be3f0), with no change to any package. It asks two things the spec rests on:

1. Can a second session with a teammate reach that teammate's own main conversation through the
   message path that exists, and can the turn it wakes there file the task?
2. Is withholding the tools enough? That is, what does a browser reach on the second session?

Run it from the repo root, with the packages built. It is copied into the package's test folder
for the run, since that is where its vitest config looks:

```bash
npx turbo run build --filter='@flow-state-dev/teammates^...'
cp specs/issues/FIX-3370/poc/pass-back/pass-back.ts packages/teammates/test/zz-pass-back.test.ts
(cd packages/teammates && npx vitest run --root . test/zz-pass-back.test.ts); rm packages/teammates/test/zz-pass-back.test.ts
```

The real Teammates host in process, on a scripted model. It proves what the server allows, not what
a real model chooses to do.
