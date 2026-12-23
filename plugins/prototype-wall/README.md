# Prototype Wall

Say an idea once. Three teammates with different taste each build a small working version and pin it to one wall. Use them right there, compare them side by side, and grow the one you like. The wall keeps which version came from which, and what you asked for in between.

![Three tea timers, and a fourth made from two of them](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/prototype-wall --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/prototype-wall-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Prototype Wall** in the sidebar. The sample works: tap the cup, drag a slider, press **Compare 1, 2, 3**.
4. Type "A tip calculator for a big table" and press **Show me three versions**. The first ones land in about half a minute.
5. Tick two, press **Compare or mix 2**, and say what a mix should take from each.

Or ask in a conversation. Tell **Purist**, **Showoff** or **Tinkerer** "Show me three versions of a packing list", and the versions appear in a card there.

## How it works

- **Purist** goes for the fewest parts, **Showoff** for the one you remember, **Tinkerer** for everything adjustable.
- A change or a mix is a new version, by any of the three. It hangs under what it was made from. Nothing is overwritten.
- Pick one, copy its code, or take it down. A version you took down can be put back.
- A wall holds 12 versions, and there is space for 12 ideas.
- If a prototype hits an error or something in it is cut off, its card says so and offers to ask for a fix.

## What a prototype can do

A prototype is code a model wrote, so it runs in a closed box: two sandboxed frames. It can’t read or change Teammates, load or send anything, store anything, open a window or go to another page. It uses made-up data and forgets everything when you close it.

One thing the box can’t stop: a browser may look up a web address before it refuses to go there, so hostile code could pass a few letters to a server that listens. Don’t type anything secret into a prototype.

A prototype that loops forever as it opens can freeze the tab in some browsers. Open Teammates again, and that version waits until you press **Run it**.

## Remove it

**Settings**, **Plugins**, **Remove**. Nothing runs by itself, so there is nothing to stop first. The walls stay in the app's own store and nothing shows them.
