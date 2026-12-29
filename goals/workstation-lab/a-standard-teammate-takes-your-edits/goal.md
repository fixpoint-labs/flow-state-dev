# workstation-lab › a standard teammate takes your edits

**Issue:** FIX-2526

**Outcome:** In the Workstation lab, a user renames Chief of Staff and adds instructions to it. Its next turn is told the new name and follows the added text, after the file's own. Its id, conversation and history stay as they were. Another user in the same organization still gets the file's Chief of Staff. Reset puts the file's version back from the next turn. A teammate the user hired can be renamed the same way.

**Input:** the lab's own workers (`packages/workstation/workforce/`), a fresh store, two users (`alice`, `bob`). The added instructions carry a random marker, so a prompt can only hold them if the edit reached it.

**Signal:** the lab's host (`packages/workstation/host.mts`) in a child process (`host.mts` here), driven over HTTP through the public client and the workforce client. Only the model is scripted: it logs the prompt each turn's first step was handed. The lab takes every request as its own user, so this host is built with `openWorkstation`'s `user` option, which takes each request as the user its client signed in as (`signedInClient` in `../lab.mts`); Alice and Bob are two users of the lab's one organization.

- **a:** after Alice's edit, Chief of Staff's next turn says *"You are Head of Operations"*, holds the added instructions and still the file's; researcher's next turn lists `teammates.chief-of-staff` as Head of Operations.
- **b:** a fresh roster read lists it once, under the same id, with the new name, `standard` and `edited`; the conversation is the same session, and the turn after the edit still reads the line said before it.
- **c:** Bob's roster names it *Chief of Staff*, unedited, and his turn says *"You are Chief of Staff"* with the file's instructions.
- **d:** after Alice's Reset, her next turn says *"You are Chief of Staff"* with the file's instructions, in the same session; the roster shows it unedited.
- **e:** Alice hires `tester` and renames it *QA Bot*: its next turn says *"You are QA Bot"*, in the same session, and the roster keeps the id `tester`.

**Anti-game:** graded on the prompts the model received and the roster the server returns, never on the calls the adapter made.

**Model:** none (scripted).

**Run:** `pnpm tsx goals/workstation-lab/a-standard-teammate-takes-your-edits/run.mts`

**Controls:** on the same command:

- `GOAL_CONTROL=ignore-edits`: the host reads a standard id from its file even when the user has their own copy (a scratch patch to `installation.ts`'s `lookupWorker`, applied as the host loads). `a:identity` and `a:instructions` must FAIL; `a:roster` may go red with them.
- `GOAL_CONTROL=one-user`: the host is built without `user`, so it takes Bob as Alice, as the lab itself does. `c:roster` must FAIL; `c:turn` goes red with it (Bob's conversation is refused 403).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-09 | (this PR) | scripted | PASS | Every leg. Chief of Staff's next turn said "You are Chief of Staff" with the new text, in the same session; Bob saw Lead; after Reset, Lead again; tester renamed QA Bot in the same session |
| 2026-11-09 | (this PR) | scripted | control `ignore-edits`: FAIL as required | a:identity ("You are Lead"), a:instructions (both), a:roster; the patch reached `installation.ts` |
| 2026-11-20 | 5a30c190 | scripted | FAIL | FIX-2763. The host never came up: tsx loads `labs/test-support/contract.ts` as CommonJS, so the named `scriptedModels` import was missing. With that read off the default export: *c:roster* (Bob's roster read Alice's "Head of Operations", edited), then Bob's conversation refused 403. The lab takes every request as its own user |
| 2026-11-20 | 5a30c190 + FIX-2763 | scripted | PASS | Every leg, on a host built with `user: signedInUser`. Bob saw "Chief of Staff"; after Reset "Chief of Staff"; tester renamed "QA Bot" in the same session |
| 2026-11-20 | 5a30c190 + FIX-2763 | scripted | control `ignore-edits`: FAIL as required | a:identity, a:instructions (both), a:roster |
| 2026-11-20 | 5a30c190 + FIX-2763 | scripted | control `one-user`: FAIL as required | *c:roster* (Bob read Alice's edit), then 403 on Bob's conversation |
| 2026-12-23 | 963b5a73f7 | scripted | FAIL | Setup: the edit is refused. A standard teammate keeps its file's instructions, and an owner adds to them (`additionalInstructions`), so the goal checked a rule the app no longer has |
| 2026-12-23 | 963b5a73f7 + this change | scripted | PASS | Every leg, with the added text after the file's own |
| 2026-12-23 | 963b5a73f7 + this change | scripted | controls: FAIL as required | `ignore-edits`: a:identity, a:instructions, also a:roster. `one-user`: c:roster, also c:turn |
