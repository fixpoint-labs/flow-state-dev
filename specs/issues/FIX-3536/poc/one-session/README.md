# POC: one session per item and person, on a board of its own

Throwaway evidence for [the spec](../../SPEC.md), not production code.

**Question:** can an orchestrator's task run in one session per item and person, wait with no lease,
be woken, be cancelled and be started again, with a replaced run unable to write?

**Run**, from the repo root after `pnpm install`. It takes a few seconds and calls no model:

```bash
pnpm exec tsx specs/issues/FIX-3536/poc/one-session/run.mts 2>&1 | grep -E "^(PASS|FAIL|ALL)|FAILED|refused"
```

It runs the real engine, task board and stores. The item, its two flows and the desk that sends to them are
small stand-ins.

**Result, 2027-01-01, on `90334df9e`:**

| Step | Seen |
|---|---|
| Start | Runs in a session of its own. The task waits with no lease |
| Start again, from another conversation | Still one task, one turn |
| An event | The same attempt, in the same session, and it reads the event |
| Cancel, then an event | The task is cancelled, and the event runs nothing |
| Start again | The same session as the first time |
| Somebody else starts while that turn is running | They get a session of their own. The first run's write is refused |
| 25 more events | All run. The first task ends with 20 messages, and a second carries on in the same session |

**Controls:**

| `POC_CONTROL` | What it changes | Result |
|---|---|---|
| `no-fence` | Writes don't check the holder and its number | The replaced run's write lands, and that line fails |
| `into-internal` | The task goes straight to a session with a reserved id | The engine refuses it, and nothing runs |

**What it also showed:** a task reaches the orchestrator's session only as a child of the session that files
it. So one session has to file every task for an item, and the item's listening session is the one that's
always the same. It doesn't cover a restart of the server, or two servers.
