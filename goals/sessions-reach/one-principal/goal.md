# sessions-reach › it one principal

**Issue:** FIX-2942 (epic FIX-2941). Its spec's goal: `specs/issues/FIX-2942/SPEC.md` → "The goal, and how we'll know it's met", the principal's rows.

**Outcome:** A run carries one principal, set at the door and carried unchanged, and a named reach admits exactly what that principal's owner may reach. A run whose principal a flow's own resolver produced reaches that flow's other sessions; one no resolver of the target's produced reads it as missing. A schedule naming a person reaches that person's sessions and none of the gateway's; schedules on the gateway are one owner and reach each other's. A run in a session a host opened reaches its owner's other sessions and no one else's. A run a webhook delivery fired is held to its own session by the delivery's mark, which is the only thing that holds it below its owner. An owner retrying a request id from before organizations is told it needs migrating; it is never given its session's organization.

**Input:** `fixtures/default.json`: the organization, the person, another person, the person a schedule names, and the scheduler's gateway user. Held-out: `GOAL_FIXTURE=alternate.json` (other names throughout) must give the same verdict. The flows are fixed by the row: `notes` (host rule), `vault` and `vault-lax` (one resolver of their own, under two host settings), `polls` (four schedules: the fallback, the gateway named, the person named twice), `desk` (a notes collection and a probe block that names another session through `ctx.resources.at`).

**Signal:** each failure is tagged `<row>:<assertion>`. A refusal is graded as the bytes the admission gives for an id nobody holds.

- **own-resolver** `admit`: a run born at `vault`'s door reaches `vault`'s other session.
- **absent** `no-principal-resolver`, `no-target-resolver`, `both-absent`, `other-settings`: a principal with no `resolvedBy`, a target whose resolver can't be named, both, and a principal from `vault-lax`'s door (same resolver, other settings) each read `vault`'s session as missing.
- **schedule** `person-reaches`: the named person's first schedule reaches the session of their second. `person-misses-own-resolver`: it reads the person's `vault` session as missing. `person-misses-gateway`: it reads the fallback schedule's session as missing.
- **gateway** `shares-owner`: the fallback and the gateway-named schedule both run as the gateway's user and reach each other's sessions.
- **hosted** `reaches-owner`: a run in a session opened through `ensureSessionRecord` (no person's request made it) reaches the person's session born at the door. `misses-other-owner`: it reads another person's session as missing.
- **webhook** `fenced`: the `desk` probe, dispatched internally in the person's own session with the delivery's origin, is refused the person's other session with `UntrustedReachError`, naming no session. `own-session`: the same run lists its own session. `owner-without-origin`: the same dispatch with no origin reaches the other session.
- **pre-org** `owner-refused`: the owner retrying a request id whose record predates orgs is given the same id, and the claim refuses it as `migration-required` (`UnattributedOrgError`), leaving the record as stored. `other-refused`: another person is given another id, and their claim is refused as another principal's.

**Anti-game:** every admission row is graded on what the one admission function a block's named reach goes through (`admitNamedSession`) answers for a real target, never on `principalOwns` or `resolvedByMatches` alone; the webhook row on what a real block got back from `ctx.resources.at`. Refusals are compared with the unknown id's answer byte for byte. Principals are the ones a real door set, read back from the request record the run wrote: an HTTP-door dispatch, the scheduled route behind its bearer secret. Only the cases no door makes (another person's session for the hosted row, a pre-org request record) are planted as a store holds them.

**Model:** n/a

**Run:** `pnpm tsx goals/sessions-reach/one-principal/run.mts`

**Controls:** `GOAL_CONTROL=<name>` on the same command. Each is a scratch patch to the engine's modules, applied as the process loads them (`goals/lib/module-patch.mts`); the run prints the patch and fails if it never reached the code.

- `own-resolver-closed` (every own-resolver target refused) must FAIL **`own-resolver:admit`**.
- `resolved-by-loose` (absent `resolvedBy` on both sides compares equal) must FAIL **`absent:both-absent`**.
- `schedule-person-unscoped` (a principal no resolver produced matches own-resolver targets) must FAIL **`schedule:person-misses-own-resolver`**. It also fails `absent:no-principal-resolver` and `absent:both-absent`: the same rule, seen from a door principal stripped of its resolver. Known co-failure, not a leak.
- `owner-user-loose` (the owner comparison skips the user) must FAIL **`schedule:person-misses-gateway`** and **`hosted:misses-other-owner`**.
- `reach-own-session-only` (a gate on reach: no run reaches a session but its own) must FAIL **`hosted:reaches-owner`** and **`gateway:shares-owner`**. It also fails `own-resolver:admit`, `schedule:person-reaches` and `webhook:owner-without-origin`, each a reach the gate refuses. Known co-failure.
- `webhook-unfenced` (`fenceNamedReach` lets a delivery's run through) must FAIL **`webhook:fenced`**.
- `claim-owns-pre-org` (the request-id claim lets an owner take over their own pre-org record) must FAIL **`pre-org:owner-refused`**.

The engine's vitest suite proves each mechanism with plain positive and refusal cases (`packages/engine/test/context/principal-mechanisms.test.ts`, `named-session.test.ts`, `transports/scheduled/schedule-session-reach.test.ts`); this goal is where each is seen to fail under its control.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-27 | fix/FIX-2942-admission on d736e17, uncommitted | n/a | PASS | all six rows; 3 person sessions reached the target, 9 unproven ones read as missing |
| 2026-11-27 | same | n/a | PASS · `alternate.json` | same verdict with `globex`, `dana`/`erin`, `u_frank`, `nightly-runner` |
| 2026-11-27 | same | n/a | FAIL (expected) · each control | `own-resolver-closed`: `own-resolver:admit` (v2 read as null). `resolved-by-loose`: `absent:both-absent`. `schedule-as-machine`: `schedule:person-reaches`. `schedule-person-unscoped`: `schedule:person-misses-own-resolver`, with `absent:no-principal-resolver` and `absent:both-absent`. `kind-not-sticky`: `sticky:kept` (reads "person"). `backfill-as-person`: `backfill:no-request`. `parent-by-bare-id`: `backfill:recreated-parent`. `claim-exact-raw`: `pre-org:owner-reuses` (given a derived id; the claim refused) |
| 2026-11-27 | fix/FIX-2942-admission on 0807493, uncommitted | n/a | PASS | all six rows; each of the eight controls fails its named row (birth window from the host grace; ambiguous births read as a machine's) |
| 2026-11-27 | fix/FIX-2942-parentless-birth on eafc495, uncommitted | n/a | PASS · default and `alternate.json` | all six rows, with the later internal turn back at +5 ms; each of the eight controls fails its named row (a request last written before the birth is not a possible birth; a live one at or before it outranks later turns). Before the session-kind change the same fixture FAILS `backfill:person-sources` (`l-http`, `l-child`) |
| 2026-11-27 | fix/FIX-2942-reach-followup on cf0241b, uncommitted | n/a | FAIL (expected) · `kind-not-sticky` | the control drifted after #5805: the write-once rule became `withWriteOnceSessionFields`, so its old target was gone and the control crashed on the patch rather than failing its row. Repointed to skip the restore for `principalKind` only; fails `sticky:kept` (reads "person") |
| 2026-11-28 | fix/FIX-2942-pre-org-refuse on 11bb5b7, uncommitted | n/a | PASS · default and `alternate.json` | all six rows; the pre-org row now asserts the refusal (the owner keeps the id and the claim refuses it `migration-required`, the record unchanged). Each of the eight controls fails its named row; `claim-exact-raw` is replaced by `claim-owns-pre-org`, since the borrowing it broke is gone |
| 2026-11-28 | fix/FIX-2942-pre-org-refuse on 9365f1e + the open-app refusal, uncommitted | n/a | PASS · default and `alternate.json` | re-run after the request routes and listings refuse a pre-org record where nothing authenticates; each of the eight controls still fails its named row |
| 2026-12-01 | fix/FIX-2942-owner-only-reach on b10c032d02, uncommitted | n/a | PASS · default and `alternate.json` | owner-only reach: the machine rule is gone, so the sticky and backfill rows and their controls (`schedule-as-machine`, `kind-not-sticky`, `backfill-as-person`, `parent-by-bare-id`) go with it. New rows `schedule:person-misses-gateway`, `gateway:shares-owner`, `hosted`, `webhook`. Each of the seven controls fails its named row: `owner-user-loose` fails `schedule:person-misses-gateway` and `hosted:misses-other-owner`; `reach-own-session-only` fails `hosted:reaches-owner` and `gateway:shares-owner` (with `own-resolver:admit`, `schedule:person-reaches`, `webhook:owner-without-origin`); `webhook-unfenced` fails `webhook:fenced` (the run read `["theirs"]`) |
