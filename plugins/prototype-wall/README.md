# Prototype Wall

Settle how a screen should work before anyone builds it. Write a short brief: the screen, and what it must do. Three teammates each build a working version with a different approach. Use them, check each one against the brief, change or mix them, then choose one and hand it over with the reason.

![A sample brief for approving expenses, with the chosen version and three others](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/prototype-wall --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/prototype-wall-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Prototype Wall**: a tab on the left rail, or a row in the sidebar on a Teammates without pages. The sample works: press **Compare 1, 2, 3**, then a name to see one at full size.
4. Write your own brief and press **Build three versions**. In our runs all three landed in about a minute.
5. Mark what each version does, press **Choose this one**, say why, and hand it over.

Or ask in a conversation. Tell **Essential**, **Guided** or **Detailed** "Show me three versions of a page for approving expenses. It must show what is over the limit." The versions appear in a card there. Where Teammates has pages, the card opens them on the wall.

## How it works

- **Essential** looks for the shortest way to done, **Guided** goes one step at a time, and **Detailed** puts everything on one screen.
- A brief takes up to 6 things the screen must do, and anything else a builder should know, such as the look to match. It is for a desktop or a phone screen.
- Only you mark whether a version does what the brief asks. One press asks for what is missing in the next version.
- A change or a mix is a new version, by any of the three. It stands under what it was made from. Nothing is overwritten.
- **Copy decision** gives you the choice, the reason, the checked brief and the versions you looked at, as text. **Hand over to** drafts a message to a teammate from your brief, your marks and your reason. You read it, change it and send it.
- A wall holds 12 versions, and there is space for 12 screens. The brief can’t be changed once its versions are started: ask for a change, or start a new one.
- If a prototype hits an error or something in it is cut off, its card says so and offers to ask for a fix.

## What a prototype can do

A prototype is code a model wrote, so it runs in a closed box: two sandboxed frames. It can’t read or change Teammates, load or send anything, store anything, open a window or go to another page. It uses made-up data and forgets everything when you close it.

One thing the box can’t stop: a browser may look up a web address before it refuses to go there, so hostile code could pass a few letters to a server that listens. Don’t type anything secret into a prototype.

The message that hands a screen over holds nothing a builder wrote: no title, no note and no code. If a teammate needs the code, press **Copy code** and give it yourself.

A prototype that loops forever as it opens can freeze the tab in some browsers. Open Teammates again, and that version waits until you press **Run it**.

## Remove it

**Settings**, **Plugins**, **Remove**. Nothing runs by itself, so there is nothing to stop first. The walls stay in the app's own store and nothing shows them.
