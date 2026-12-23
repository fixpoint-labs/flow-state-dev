# Evidence Board

A detective's string board for a messy question. Pin theories and clues, tie them together with string, and see which theory holds. Cut one string and the leading theory can fall.

![A theory falling after its string was cut](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../examples/plugins/evidence-board --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/evidence-board-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Evidence Board** in the sidebar. A sample is open. Cut the frayed string and watch the leader fall. **Undo** ties it again.
4. Type your own question and press **Start a board**.

## How it works

- A solid clue counts 3, a shaky one 1. A string can support a theory or argue against it. The highest sum leads, and the sum is always shown.
- A theory with nothing left to hold it up falls.
- Drag a card to move it. Drag from a pin to tie. Cut with the scissors on a string, or draw across it.
- **Sleuth** looks for clues on the web and in your project, and pins each with its source. Web search needs a search key in Teammates; without one, Sleuth can still open pages it knows and read your project.
- **Skeptic** attacks the leader and frays the string it trusts least, with a reason. It can't cut: you do.

Everything on the board also works from the list beside it, with the keyboard, and in a narrow window.

The board holds one question, 5 theories and 16 clues.

## Remove it

**Settings**, **Plugins**, **Remove**. Your board's data stays in the app's own store and nothing shows it.
