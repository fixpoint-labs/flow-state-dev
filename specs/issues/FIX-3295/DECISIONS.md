# FIX-3295 · Decisions

[Spec](SPEC.md) · **Decisions**

Settled with Jake before this spec (relayed by the product lead, 2026-12-16): the switch covers
starting coding tasks on the coder only; it defaults to today's behaviour and can be turned off
for Chief of Staff; it lives in *Hire a teammate* and *Edit teammate*; its label is **Can start
coding tasks**.

## D1

**The switch is the coder's place on the teammate's conversation delegate list, changed through
workforce's existing `addDelegate` / `removeDelegate`.**

- **Why:** that list is already the one grant: a teammate files a task only for a delegate on it
  that takes one. Teammates holds one conversation per teammate, so the conversation's list is
  the teammate's. A change applies from the next turn and is stored with the conversation, so it
  survives a reload and a restart.
- **Rejected: a new `codes` setting.** A second source for the same grant, which the board would
  also have to read. One mechanism per job.
- **Rejected: writing the worker's `delegates:` through Edit's `settingsPatch`.** A conversation
  copies that list once, so an existing conversation would not change. And Chief of Staff's
  `all` can't be written back by a tool.
- **What it locks in:** turning it off for Chief of Staff turns its conversation's `all` into a
  written list without the coder. That list then doesn't follow later hires, which costs nothing
  today because only the coder takes tasks. Turning it back on adds the coder again.
- **Would change my mind:** Teammates giving a teammate more than one conversation. Then the
  switch would have to set the worker default too.

## D2

**At hire, the switch sets the new teammate's default list (`settings.delegates: [coder]`); its
conversation copies it on first read.**

- **Why:** the new teammate has no conversation yet. The worker default is the same list's
  starting value, not a second mechanism.
- **Rejected:** hire, then open the conversation and `addDelegate`. Two writes that can half-fail.

## D3

**The page reads each conversation's live delegate list (the delegates view). *Code with*, the
switch's value and the empty conversation's coder line all read it.**

- **Why:** the lab context's declared map is the built-in team's files at start. It never sees a
  hire or a flipped switch.
- **Kept on the declared map:** the sidebar's Team / Contributors split. Moving Researcher into
  Team when it can code is a separate call.

## Notes for the implementer

- The coder is the roster worker on `CODER_FLOW` (`takesTasks`); look it up from the roster,
  don't hard-code `teammates.coder`.
- `addDelegate` refuses a worker already on the list, and `removeDelegate` one that isn't: send
  only a real change.
- Reading the delegates view copies the defaults into a never-read conversation. That is the
  documented first use, not a side effect to avoid.
- Check whether *Reset* of a teammate touches its conversation's list; say what it does in the PR.
- If coding is switched off for the whole lab (FIX-3258), there is no coder: hide the switch.
