# Dry Run

The team acts out your plan before you do it, and marks the step where it falls apart. Each role
knows only what the plan tells it, so the thing nobody asked for shows up on stage, not on the day.

![Marketing is stopped at step seven of a sample price launch: it is waiting on Legal, and no step asks Legal](screenshot.png)

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/teammates exec tsx cli/bin.ts pack ../../plugins/dry-run --out /tmp`
2. In Teammates, open **Settings → Plugins**, add `/tmp/dry-run-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Dry Run** in the sidebar. A sample is on stage, stopped at step seven. Press **Play from the start** to watch it get there, then **Act out the fixed plan**.
4. Write your own plan underneath, one step a line with who does it, and press **Act it out**. For example:

   ```
   1. Product writes the new contract terms and gives them to Marketing
   2. Design makes the picture and sends it to Marketing
   3. Marketing writes the email and shows it to Support
   4. Marketing sends the new contract terms to every customer
   5. Support answers questions
   ```

   This one has a single fault: it should stop at step four, because nobody asked Legal. A model decides, so now and then it finds something else too.

A teammate's reply that holds a list of three steps or more gets a **Dry run this** button. It fills
the plan in; you start it.

## What it does

- A model reads the plan and plays each role, giving it only its own earlier steps and what the plan's words told it. This uses the model your teammates use, when it is one Dry Run allows (the list is in `kit/models.ts`, plus `TEAMMATES_MODEL` and `TEAMMATES_MODELS`), else one that is, and the screen says so. It makes one call to read, one a step, and one for each thing a role asks for.
- A step turns red when nothing in the plan provides what it can't go on without, or only a later step does. Anything you'd sort out on the way is a small note.
- The fix adds the missing step or moves the late one, and changes nothing else. **Act out the fixed plan** plays only the steps that know something new.
- **Not a problem** waves a stop through, because it's taken care of or because Dry Run is being too strict. The plan goes on, and the fix leaves that stop alone.

## Good to know

- It can miss things, and it can stop at something you'd shrug at, most of all in plans about building work or permits. A plan that runs to the end isn't proven.
- One plan at a time, up to 24 steps, with up to 10 people doing them. It is kept for you only, and is still there after a restart.
- It only acts. Nobody is messaged and no task is made.

## Remove it

**Settings → Plugins → Remove**.
