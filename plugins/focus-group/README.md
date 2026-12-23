# Focus Group

Six invented customers who remember what they asked for. Show them each release and they react, each in their own voice. When a release doesn't have the thing they're waiting for, they say so: “You still haven't fixed export. I asked in October.”

![Six customers at a table. Marge has her arms crossed and says you still haven't fixed export; the slip under her words shows when she asked. Otto's chair is empty.](screenshot.png)

- **The record is real, the people aren't.** What each one asked for, when, and how many releases went by is stored and shown under their words. Only the words come from a model.
- **Nothing is settled without proof.** A customer lets go when the release really says so, in words you can see. “Planned for spring” doesn't count. You can also say you fixed it, or already have it.
- **After three releases without it, one walks out.** At most one a release. Fix it, and they come back.
- **Show them ideas too**, like a price or a plan. Nobody holds an idea against you.
- **Moderator**, a teammate, reads it all and says what to fix first and who it wins back.

The six answer on three small models, one each from OpenAI, Anthropic and Google, where the server has a key. With a key for only one, the screen says so. Showing them something makes six short model calls.

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/teammates exec tsx cli/bin.ts pack ../../plugins/focus-group --out /tmp`
2. In Teammates, open **Settings → Plugins**, add `/tmp/focus-group-1.0.0.fsd-plugin`, approve it and restart.
3. Press **Focus Group** in the sidebar, then **Show them today's release**. This sample needs no model.
4. Type what you make and press **Invite my six**.
5. Show them an older release first, with the date it came out. Then show them today's.

## Remove it

**Settings → Plugins → Remove**. Nothing keeps running. To forget the group as well, press **Start over** in it first.
