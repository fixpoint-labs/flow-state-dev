# Game Design

A design document, a playable prototype and the numbers between them, with a conversation beside them. Describe a game and Game Maker builds a small working version of it. Then you find the fun: drag a speed, a cost or a wave's health while the game runs, and the game and the document follow at once. Say what should be different, and the next version is built.

![A game being played above its numbers, beside the conversation that made its second version](screenshot.png)

- **One conversation per game.** Ask for the next version, or what Game Maker thinks, beside the game. The version you have open is the one a change starts from. A version built in another conversation has a link to read it.
- **Numbers you can tune.** Every number that matters is a slider under the game and a value in the document's sentences. Lists, such as health per wave, are bars you drag.
- **Versions that stay.** Save the numbers you like as a new version, ask for a change, or rewrite a rule in the document and have it built. The version you started from stays as it was, and a number you set yourself survives the next build. **All** lists every version with what it changed and how it played, up to 60 in a game.
- **Compare.** Play two versions one after the other with the same luck, or both at once with the same keys, and see every number and rule that differs.
- **Playtest notes.** A note stays with the version it was made on, with the moment in the round and the numbers you had set. Game Maker reads them for the next version.
- **Take it along.** Export the game as one web page, the design document as Markdown, or the numbers as JSON.

It makes prototypes: 2D, on one screen, with simple shapes and no sound.

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/game-design --out /tmp`
2. In Workstation, open **Plugins** at the bottom of the left rail, press **Install plugin**, choose `/tmp/game-design-1.0.0.fsd-plugin` and press **Approve and restart**.
3. Press the **Game Design** tab on the left rail, then **Try a sample game first**.
4. Press **Play**. While you walk, drag **Wolf speed** up, or **Fire burns down** to zero.
5. Press **Compare**, then **Play both at once**.
6. Back in the list, press **Remove sample** and describe a game of your own. A version takes about a minute, and you ask for the next one in the conversation beside it.

Game Maker isn't on your list of teammates: you talk to it beside a game. Other teammates can hand it a game to build, such as Chief of Staff when you ask there.

## Where a game's code runs

Game Maker writes the code, so it is treated as untrusted. It runs in a worker inside a sandboxed frame that can reach neither Workstation nor the network, and draws on one canvas. The page sends it key presses and numbers, and hears back only that a round ended or the code failed. A game that hangs is stopped after three seconds, and the page stays usable.

## Remove it

**Settings → Plugins → Remove**.
