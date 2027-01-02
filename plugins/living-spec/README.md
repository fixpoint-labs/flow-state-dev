# Living Spec

A list of what your project must do, where each requirement is checked against the project's files. You see which ones are proven, by what text in which file, and which one a later change broke.

![A requirements list with one broken line opened, and beside it the conversation where Spec Checker says why it is broken](screenshot.png)

## When it helps

- **Before a release.** Open it and press **Needs work**: these are the promises nothing in the code shows any more.
- **When a requirement changes.** Edit the line. It loses its proof, together with the lines that depend on it, and the work to win it back is offered.
- **When somebody asks "does it do that?"** The answer comes with the file and the text that shows it. **Copy as Markdown** takes the whole list along, with its evidence.

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/living-spec --out /tmp`
2. In Workstation, open **Settings**, then **Plugins**. Add `/tmp/living-spec-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Living Spec** on the left rail. There is a labelled sample to try. Press **Change line 2 to 50,000**: two lines lose their proof, and two tasks are offered. **Undo** brings the proof back.
4. Press **Draft it from this project** for a spec of your own, or **Write or paste a list**.
5. Change the text that proves a line in your editor, and watch the line turn to **Broken**.

## Where it opens

Living Spec has a tab on the left rail and fills the main area. Your conversation with Spec Checker is to the right of the spec, and the button at the top right hides it. On a narrow screen that button switches between the two. The tab counts the broken lines.

The line you open is kept in the address, so a reload or a link comes back to it. Its details unfold in the list, or stand beside it where there is room.

## How it works

- Every line shows the reason for its status, who checked it and when. Press the reason to see the file and the text.
- A proof is a file and the exact text in it. Living Spec looks for that text again every time it is shown, so a status follows the files within seconds. In the common programming languages, text in a comment doesn't count. And text that is in the file more than once is refused when the proof is recorded. What it can't see: code around the text that changed what it does, or the same text added elsewhere in that file later. Whether the text really shows that the line is true is Spec Checker's judgement, or yours, and you can read it.
- A proof belongs to the words it was made for. Changing them takes it away, even for a typo. Put the words back, undo, or have the line checked again.
- A line can depend on another. "A full export finishes in under 10 seconds" depends on how large an export can be, so it loses its proof when that changes.
- You can give your own word where no file can show it. It is marked **Your word** and counted apart.
- **Spec Checker** reads your project and records proof. A **coder** (Claude Code, Codex or Cursor) makes changes: the one Chief of Staff prefers, or else the first that is ready. A line that isn't true may be the one that is wrong, so you decide for each whether to correct its words or send a coder. A finished task is never proof on its own: Spec Checker checks your folder afterwards. It does that by itself while the spec is open, and otherwise when you press the button.
- Spec Checker can't start a task for a coder. You start them on the spec's screen, and they are kept in Chief of Staff's conversation, where you can follow them. By default a finished change opens a pull request, and the line says so until it is merged. Pull it into your folder then, and have the line checked. **Settings**, **Coding** can keep changes on a local branch instead, which you merge from the task.

Spec Checker reads the project as it is on your disk: the folder Workstation is open on, or the whole repository around it. In a git repository it leaves out what git ignores, and reads nothing when git can't say what that is. It also leaves out files whose names suggest a secret, such as `.env` files and keys, but a secret in an ordinary file can be read. It can't run tests.

There is one spec, with up to 30 lines. Tasks for a coder need coding to be on in Workstation, and one coding agent that is ready.

## Teammate

The plugin adds one teammate: Spec Checker (`living-spec.checker`). It isn't on your team list, because you talk with it beside the spec. There is one conversation, and what the page's buttons ask is said there too. Chief of Staff is told to ask it when you want to know whether the project keeps a promise. To change how it works, open **Plugins**, **Living Spec** and press **Edit** next to it.

## Remove it

**Settings**, **Plugins**, **Remove**. Your spec stays in the app's own store and nothing shows it.
