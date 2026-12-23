# Dry Run

Paste a plan. Dry Run finds the few things it's missing (an approval, a permit, a hand-over, a check),
says which step each one would stop, and puts it where it belongs with one press.

![A price launch with two things that would stop it: Legal hasn't approved the new terms, and Support gets its answers after the email goes out](screenshot.png)

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/teammates exec tsx cli/bin.ts pack ../../plugins/dry-run --out /tmp`
2. In Teammates, open **Settings → Plugins**, add `/tmp/dry-run-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Dry Run** in the sidebar. An example is there to try the buttons on.
4. Paste your own plan, one step a line with who does it, and press **Check the plan**. For example:

   ```
   1. Product writes the new contract terms
   2. Design makes the picture
   3. Marketing sends the new contract terms to every customer
   4. Support answers questions
   ```

   It should say that step three needs Legal first. A model decides, so the words differ, and now and then it finds something else too.

A teammate's reply that holds a list of three steps or more gets a **Check this plan** button. It fills
the plan in; you start the check.

## What you can do with each gap

- **Add as step 3** puts the missing step in, as early as it can be done. When the plan has it too late, the button moves it.
- **Copy a request** gives you a message to the person, with what you need and for which step.
- **Already settled** and **Not needed** take it off the list, and later checks don't raise it again. **Undo** brings it back.

The table under them is your plan as it now stands. Press an owner to change it, or **Name an owner** where
there is none. Then check it again, copy it, or press **Hand to Chief of Staff**: you read and change the
message first, and Chief of Staff files tasks for what your team can do and lists what you have to ask others.

## Good to know

- It can miss things, most of all what only you know. A plan with nothing left open isn't proven.
- A check is two model calls, usually 3 to 15 seconds together. It runs on the model your teammates use when Dry Run allows that one (the list is in `kit/models.ts`, plus `TEAMMATES_MODEL` and `TEAMMATES_MODELS`) and there's a key for it, else on one that fits both.
- One plan at a time, up to 40 steps. It is kept for you only, and is still there after a restart.
- Nothing is sent to anybody. The one message it can send goes to Chief of Staff, when you press **Send**.

## Remove it

**Settings → Plugins → Remove**.
