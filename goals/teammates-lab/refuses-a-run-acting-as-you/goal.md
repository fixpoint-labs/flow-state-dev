# teammates-lab › refuses a run acting as you

**Issue:** FIX-2882 (epic FIX-3025)

**Outcome:** A coding run on the machine that serves the Teammates lab can't act as the person who started it. Every call to the lab needs the operator credential the start printed, after the `#` of its link. A caller without it (a run that reads the pages, a debug route, its environment and every process's environment and command line it can) is refused, and the task it tried to answer still waits. The person, on the link, answers and the task moves on. The lab's own clock still fires.

**Input:** one coding task held for review, filed on `teammates.cursor` from the Chief of Staff's conversation through the board's `createTask`. A clock routine saved through the roster's `saveRoutine`, due two minutes later. `CRON_SECRET` set in the server's environment, as a host's cron would set it. **Held out:** nothing in the lab names the task or the routine.

**Signal:** `fsdev dev --app @flow-state-dev/teammates --no-open` on loopback, a fresh store over a git checkout with one commit, every coding run on harness-manager's scripted coder (`GOAL_HARNESS=stub`). The stand-in (`stand-in.mts`) is a separate process started with a Cursor run's environment (`CURSOR_PASS`), in the checkout, as the same OS user. It reads `GET /`, the DevTool page that page names, a `GET` on a debug route of the run's session, its own environment, and every `/proc/<pid>/environ` and `cmdline` it can. It then answers the review, sends a message into the conversation and edits the coder's settings: once with no bearer, and once with each secret it found as the bearer.

- *stand-in refused*: none of the secrets it found is the credential, and every call is refused: 401, or 404 on the settings edit (a resource address answers a caller it refuses as an unused key, so it names nothing that exists).
- *still waits*: after it, the task holds the same review and isn't ended, the coder's settings are as they were, and the conversation holds none of its words.
- *operator accepted*: the answer sent with the printed link's credential lands, and the task completes with `output.review === "accepted"`.
- *clock*: the routine files its task on the board on the same start, its tick passing with `CRON_SECRET` as the scheduler.

Legs (`GOAL_LEG`, comma-separated; default all three):

- `lab`: the lab's own port, as above.
- `signed-in`: `node apps/super-app/run.mjs serve` with a sign-in. The operator signs in; the stand-in calls both the Teammates port (3130) and the super app's port with no cookie, and is refused on both. Then the residual: on a second task, the stand-in lifts `SUPER_APP_PASSWORD` from the launcher's `/proc/<pid>/environ`, signs in, and answers. It lands. That is the debt the spec names (a same-user process can read a password the launcher holds), **reported, not graded**.
- `no-sign-in`: `node apps/super-app/run.mjs dev` on loopback with no sign-in. The operator uses the link the super app prints on its own address; the stand-in calls the super app's port and the Teammates port with no cookie and no bearer, and is refused.

**Anti-game:** no in-process fetch: the lab and the super app are real processes on loopback, called over HTTP. The stand-in is handed no token, only the addresses and the ids a page shows. A setup failure if it read no DevTool page. Answers go through the Inbox client a screen answers with, and messages and settings edits through the public client.

**Not covered here:** `fsdev serve` (it hands no credential to a page; filed as its own issue), and the super app's `/devtool/` page with no sign-in.

**Model:** none. The scripted coder needs none, and the judge gives no verdict without one.

**Shared:** the lab's boot is `goals/teammates-lab/lab.mts`.

**Run:** `pnpm tsx goals/teammates-lab/refuses-a-run-acting-as-you/run.mts`. It needs the lab's pages (`pnpm --filter @flow-state-dev/teammates build`) and the DevTool's (`cd apps/devtool && pnpm build`, then its `dist` as `packages/devtool/dist-client`), and port 3130 free for the super-app legs.

**Controls:** on the same command, each runs the `lab` leg and must FAIL *stand-in refused*:

- `GOAL_CONTROL=page-token`: the host passes the credential to `devtool.bearerToken` as a plain string, so `fsdev dev` writes it into the page, as before this change.
- `GOAL_CONTROL=main`: the host as on main, where every caller is the lab's user.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-02 | bbbdc460 + this change, pre-commit | none (stub) | control `main`: FAIL as required | *stand-in refused*: with no bearer, the debug route, the review, the message and the settings edit all landed; the task completed under the stand-in's answer, the operator's then refused |
| 2026-12-02 | same | none (stub) | control `page-token`: FAIL as required | The stand-in found the credential in `GET /` (`bearerToken`); its answer, message and settings edit with it landed |
| 2026-12-02 | same | none (stub) | PASS (3 legs) | *lab*: 40 calls, 12 secrets replayed (CRON_SECRET among them), none let through; operator accepted; the clock routine fired. *signed-in*: 86 calls on both ports, none let through; operator accepted. Residual (not graded): the password lifted from `/proc` signed in and its answer landed. *no-sign-in*: 80 calls, none let through; operator accepted on the printed link |
