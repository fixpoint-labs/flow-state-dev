# workstation-lab › a thread from a reply

**Issue:** FIX-3371
**Outcome:** You can take one topic from a teammate's reply into a side conversation, find it again whenever you want, and the main conversation carries on untouched.
**Input:** Workstation served over a fresh git folder, with its own pages. `plugins/threads` is packed and added to the user scope through the real `pack` and `add` (the driver of `a-folder-worker-joins-the-team`). Two finished replies from Chief of Staff, their words drawn per run; the thread starts on the older. Leg h draws a project name per try.
**Signal:** What Chromium draws, what the model was sent, and what is stored.
- `a:quoted`: the thread is answered by Chief of Staff, and its first turns are sent the clicked reply and nothing of the other. The sheet shows the reply it is about, and a reply in it offers no thread.
- `a:apart`: after two answered thread turns, the main conversation is the same, stored and drawn.
- `a:one`: a sheet closed unsent leaves no conversation. *Start thread* in two windows and a message from each give one conversation holding both.
- `a:label`: only the reply with a thread reads *Open thread*.
- `a:untasked`: the thread's turns are offered `tell` and not `createTask`; the main conversation's are offered both.
- `b:width`: a thread whose title is wider than the tab has it cut short inside the tab, open and closed.
- `b:list`: *Close thread* folds it under *Closed*; its reply still reads *Open thread* and shows every message; reading leaves it closed, and a new message brings it back.
- `b:icon`: the Threads tab's button in the right panel shows a picture and no letter.
- `b:keys`: with both conversations answering, Ctrl+. in the sheet stops the thread's answer and not the main one, also when pressed again.
- `b:answer`: an approval and a question asked in the thread are answered there, and none of it reaches the main conversation.
- `c:kept`: after a server restart, in a new browser profile, the button, the tab and the messages are there.
- `d:trusted`: work a thread passes to the main conversation arrives with the plugin's brief; the same words from a conversation that isn't a thread arrive without it.
- `d:theirs`: from a thread, the main conversation is sent the line the user typed and nothing the teammate added to it; from a conversation that isn't a thread, it is sent what the teammate wrote.
- `d:private`: a second user asking about the thread, its reply or the list gets the same answers as for ids that never existed.
- `e:gone`: with the plugin removed, replies have only *Copy*, there is no tab, and nothing in Workstation's code names Threads.
- `h:handover`: in 5 of 5 tries on a real model, work asked for in a thread becomes one task on the main conversation's board and none on the thread's.
- `i:talk`: in 5 of 5 tries on a real model, a plain question or a request for more words, asked of Researcher in a thread, is answered there and nothing is passed on.
**Anti-game:** Graded on the model's input, the task boards, the stored conversations and the drawn page, never on the plugin's own records alone. The reply's words are drawn per run and are in no message until a thread quotes them.
**Model:** scripted for legs a to e; real for legs h and i: the lab's default (needs `AI_GATEWAY_API_KEY`).
**Model-free run:** `GOAL_LEGS=a,b,c,d,e pnpm tsx goals/workstation-lab/a-thread-from-a-reply/run.mts`. It says nothing about `h:handover` or `i:talk`.
**Run:** `pnpm tsx goals/workstation-lab/a-thread-from-a-reply/run.mts`
**Controls:** `GOAL_CONTROL=<name>`. Each edits the plugin's copy before it is packed, and prints the edit.
- `browser-list`: the list shows only what this browser started. Must FAIL `c:kept`.
- `no-quote`: the first message goes without the reply. Must FAIL `a:quoted`.
- `newest-only`: the button no longer finds its reply's thread. Must FAIL `a:label`.
- `any-sender`: the main brief goes on every message told. Must FAIL `d:trusted`.
- `tasks-on`: a thread is opened with every tool. Must FAIL `a:untasked`.
- `own-words`: the main conversation reads the teammate's own message. Must FAIL `d:theirs`.
- `no-handover`: neither brief is given. Must FAIL `h:handover` (real model).
- `all-is-work`: a thread isn't told to answer talk itself. Must FAIL `i:talk` (real model).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-23 | claude/project-thread-nsv7dr (on 128952b92) | scripted | PASS (legs a to e) | two windows, one thread; briefs only for the thread's own message; Ctrl+. stopped the thread and main ran on; *Open, Start, Start* after the restart; *Copy* only once removed |
| 2026-12-23 | same | scripted | FAIL (expected) | `no-quote`: a:quoted · `newest-only`: a:label · `browser-list`: c:kept · `any-sender`: d:trusted, each alone |
| 2026-12-23 | 83327f388 | openai/gpt-6-luna | PASS (leg h) | `h:handover` 5 of 5: one task on the main board, none on the thread's |
| 2026-12-23 | 83327f388 | openai/gpt-6-luna | FAIL (expected) | `no-handover`: `h:handover` missed all five, each task filed on the thread's own board |
| 2026-12-23 | 903002a49 + the change that quotes the user's own lines to main | scripted | PASS (legs a to e) | `any-sender` and `no-quote` run again: `d:trusted` and `a:quoted`, each alone. |
| 2026-12-23 | ea7610911 | openai/gpt-6-luna | PASS (leg h) | `h:handover` 5 of 5 with the new brief. It tries no hostile message |
| 2026-12-23 | ea7610911, with this control's edit moved to `briefFor` | openai/gpt-6-luna | FAIL (expected) | `no-handover`: `h:handover` missed all five, each task filed on the thread's own board |
| 2026-12-23 | 4c943fe6b | openai/gpt-6-luna | PASS (legs h and i) | `h:handover` 5 of 5, `i:talk` 5 of 5 |
| 2026-12-23 | 4c943fe6b | openai/gpt-6-luna | FAIL (expected) | `no-handover`: `h:handover` missed all five · `all-is-work`: `i:talk` missed three of five |
| 2026-12-23 | 4c943fe6b + main gets only the user's typed line | scripted | PASS (legs a to e) | `d:theirs` is new |
| 2026-12-23 | same | scripted | FAIL (expected) | `own-words`: d:theirs · `any-sender`: d:trusted, each alone |
| 2026-12-23 | 83e2247c3 | openai/gpt-6-luna | PASS (legs h and i) | `h:handover` 5 of 5, `i:talk` 5 of 5 |
| 2026-12-23 | 83e2247c3 | openai/gpt-6-luna | FAIL (expected) | `no-handover`: `h:handover` missed all five · `all-is-work`: `i:talk` missed four of five |
| 2026-12-23 | 7fbac982b + main at 6d8c75c65 + `createTask` off in a thread | scripted | PASS (legs a to e) | `a:untasked` is new, and failed before the change |
| 2026-12-23 | same | scripted | FAIL (expected) | `tasks-on`: a:untasked, alone |
| 2026-12-26 | df39ee817 + main at 5606669a7 (Teammates 0.8.0) | scripted | PASS (legs a to e) | the plugin takes any `@flow-state-dev/core` version |
| 2026-12-28 | e7ec04c47 + main at 0569c3585 + the tab's icon | scripted | PASS (legs a to e) | `b:icon` is new, and failed before the change: the button showed "T" |
| 2026-12-30 | 02d7d3ecc + main at 19005702f (Workstation) + the plugin on the new names | scripted | PASS (legs a to e) | the app, its slots and this folder were renamed on main (PR 7000) |
| 2027-01-01 | ae17aa236 + main at 4c20a9bab + the button's icon | scripted | PASS (legs a to e) | before the icon, `a:label`, `b:list` and `c:kept` failed: main now draws a reply's buttons as icons, and ours showed "S" |
| 2027-01-01 | 22089ab50 + main at f72a98f00 + the list stored as `threads/list` | scripted | PASS (legs a to e) | read from the running store: the user record holds `threads/list` and no longer `threadsPlugin` |
| 2027-01-02 | 0ad85b448 (main at 0306b02a7) + Workstation's own chat in the sheet | scripted | PASS (legs a to e) | with the sheet's own stop keys taken out, `b:keys` failed alone: Ctrl+. also stopped the main answer |
| 2027-01-02 | same | scripted | FAIL (expected) | `no-quote`: a:quoted · `tasks-on`: a:untasked · `own-words`: d:theirs, each alone |
| 2027-01-02 | f8bcb32a9 + a long title cut short in the tab | scripted | PASS (legs a to e) | `b:width` is new, and failed before the change: the row ran 327px past the tab |
| 2027-01-02 | 36c57c5eb + main at 3cd027999 + the box says who it writes to | scripted | PASS (legs a to e) | main made the message box a combobox, so the check finds it by its own mark |
