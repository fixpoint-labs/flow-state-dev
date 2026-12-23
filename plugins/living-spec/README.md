# Living Spec

A spec where every line says whether it is still true. A line is green when text in one of your files shows it. It turns red when a later change takes that text away, and grey when somebody changes its words.

![One changed sentence cost two lines their proof, and the tasks to win it back are ready to start](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/living-spec --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/living-spec-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Living Spec** in the sidebar. A sample is open. Press **Make it 50,000**: two green lines go grey, and two tasks are offered. **Undo** brings the proof back.
4. Press **Have Prover draft it from this project** for a spec of your own, or type one statement on each line and press **Start**.
5. Change the text that proves a green line in your editor, and watch the line turn red.

## How it works

- Every line shows the reason for its color. Press it to see the file, the text and who checked it.
- A proof is a file and the exact text in it. Living Spec looks for that text again every time it is shown, so a color is never out of date. It checks that the text is there. Whether the text really shows that the line is true is Prover's judgement, or yours, and you can read it.
- A proof belongs to the words it was made for. Changing them takes it away, even for a typo. Put the words back, undo, or have the line checked again.
- A line can lean on another. "A full export finishes in under 10 seconds" leans on how large an export can be, so it goes grey when that changes.
- You can give your own word where no file can show it. That mark is hollow, and it is counted apart.
- **Prover** reads your project and records proof. **Coder** makes changes. A finished task never turns a line green on its own: Prover checks your folder afterwards. It does that by itself while the spec is open, and otherwise when you press the button.
- Prover can't start a task for Coder. You start them on the spec's screen, and they are kept in Chief of Staff's conversation, where a change waits for you.

Prover reads the project as it is on your disk: the folder Teammates is open on, or the whole repository around it. It skips `.env` files, keys and other files that usually hold secrets. It can't run tests.

There is one spec, with up to 30 lines. Coder's tasks need coding to be on in Teammates.

## Remove it

**Settings**, **Plugins**, **Remove**. Your spec stays in the app's own store and nothing shows it.
