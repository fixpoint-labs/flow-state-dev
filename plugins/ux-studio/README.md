# UX Studio

Takes a picture of your running app and brings back ideas for a better one, drawn as finished screens. Or say what a new screen is for, and try out a few before anyone builds one. Choose the ones to build, or ask for a new set.

![UX Studio](screenshot.png)

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/ux-studio --out /tmp`
2. In Workstation, open **Plugins** in the left rail, press **Install plugin**, choose `/tmp/ux-studio-1.0.0.fsd-plugin`, and press **Approve and restart**.
3. Press the light bulb on the left rail, then **Show me a sample**. **Try it** in its second set opens an idea that works.
4. For your own app: start it, say what should be better, and press **Draw ideas**.

You need:

- **A coding agent that Workstation can run**: Claude Code, Codex or Cursor, signed in. It draws the ideas and builds the ones you choose. Drawing a set takes it some minutes and uses its plan or key.
- **Chrome, Edge or Chromium** on the computer Workstation runs on, for the pictures. UX Studio finds it by itself. `UX_STUDIO_BROWSER` names another one.

## What it does

- **A brainstorm** starts from the app's address, or from images you choose, drop or paste. For a screen that doesn't exist yet, it starts from what you say it must do, and the ideas go about it in different ways. Each one is kept with all of its sets, up to 20. The list on the left has them all, and marks the ones with new ideas.
- **Archive** a brainstorm you are done with, on its card or its own page. It leaves the lists and the count of new ideas, and keeps its sets, pictures and conversation. **Archived** has them all, each with **Bring back**. Up to 40 can be open at once, and the archive doesn't count.
- **A set** is up to four ideas. Each has a picture, why it helps, what changes and how big a job it is. Open one to drag between the screen now and the idea.
- **Try** an idea before it is built. Tick **Ideas I can try** when you ask for a set, and each of its up to three ideas is a page you can press and type in, with made-up data. **Try it** opens one over the whole window, with the others of its set a press away. **Make it work** on an idea you only have a picture of brings that one back as a page that works.
- **Copy** any picture, of an idea or of the screen now, and paste it into a chat or a document. Where the browser won't copy images, as when Workstation is open from another computer over plain HTTP, the button saves the file instead.
- **A conversation** with the UX Studio teammate is beside every brainstorm, one for each, and it stays with it. Say what should be different, ask about an idea, or give it pictures: press +, drop them or paste them, up to four a message. The teammate sees them, and so does the coding agent that draws the next set. The teammate doesn't see the page's own pictures until you press the eye beside the box, which puts the one on screen in your message. The last twelve are kept. Each set shows as one line there, from being drawn to its ideas.
- **Go on** by saying what you want in the conversation, by refining one idea, or with **Ask for a new set**. The agent is told what you have seen and what you chose.
- **Build** is always your press, on the page or in the conversation. It asks the UX Studio teammate, one of your direct reports, for the chosen ideas in its main conversation. The teammate hands them to a coding agent as one task, shows that task in its conversation, tells you how it went and tries again when it failed. The work waits on a branch on this computer until you review it, and no pull request is opened by itself. Each idea's card shows where its build stands. One that never starts says so, and can be started again.
- **Chief of Staff** can start a brainstorm: "Try some new ideas for the orders page", or "Prototype a screen for approving expenses".

## Bring in ideas from earlier versions

Earlier versions left each set's pages in the run folder of the coding agent that drew it, at `.flow-state/data/harness-manager/ux-studio/<brainstorm>_<id>/`, with `idea-N.html` and `ideas.json`. To look at them here, open the UX Studio teammate's main conversation and say where they are: "Import my older ideas from ~/flow-state-dev-backups/ui-ideas-mockups". The teammate looks through every run folder under the one you name.

- A set comes in only when one of your brainstorms lists it. The others are named in the answer, with why they were left out.
- Each idea's page is kept with the brainstorm, and photographed when Chrome, Edge or Chromium is there. A picture that came with the set is kept as it is where that can't be done.
- The folders are only read. Running it again gives the same result.
- It brings in the sets, not the screens they were drawn for: going on from an older brainstorm still asks you to start a new one.

## How the pictures are made

They aren't generated images. UX Studio opens your app in a browser of its own, photographs it and copies its page. The coding agent redraws that copy with your project's code beside it, and each page is photographed again. Scripts don't run on those pages, and they can't reach the network.

An idea you can try does run its script, which a coding agent wrote. It runs in a closed box inside Workstation: it can't read anything of Workstation's, open a window, or load or send anything over the network. Two things the box can't stop. The browser may still look up the name in an address it then refuses, so a hostile page could give away a few letters that way. And a page that gets stuck after you press something can hold up Workstation until you close or reload it. A page that gets stuck by itself is found when its picture is taken, and never opens in your window.

It opens apps on the computer Workstation runs on, and pages on the open web, but nothing on a private network. A page from the web is only photographed, not copied, because the coding agent reads the copy and a stranger's page could tell it what to do. The agent then works from the picture. Where Workstation runs as root, only apps on that computer are opened, and ideas are pictures only, none to try.

## What it doesn't do

- Sign in. The browser it opens knows none of your accounts, so for a screen behind a sign-in, give it an image.
- Start your app.
- Follow a brainstorm across several pages by itself. Add a picture of each, up to six.

Pictures and pages are kept as files of the brainstorm, in the storage Workstation uses for all of its files. Deleting a brainstorm deletes them. A coding agent gets a copy of what its task needs, in a folder under `ux-studio` in Workstation's data folder. It draws a set in a temp folder of its own in `.flow-state`, with no worktree and no branch, and can look at the pictures of the sets before it. It needs a Workstation that can give a task a temp folder.

## Remove it

**Settings → Plugins → Remove**.
