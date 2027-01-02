---
name: plugin-workers
description: Write a plugin's teammates as files, a WORKER.md and its skills, with the tools and mixins it may use and instructions it can follow.
---

# A teammate, as files

A plugin's teammate is a folder with a `WORKER.md`, and skills beside it:

```
workforce/teams/<team>/TEAM.md                            the team, when it is the plugin's own
workforce/teams/<team>/workers/<id>/WORKER.md             joins the team as <team>.<id>
workforce/teams/<team>/workers/<id>/skills/<skill>/SKILL.md
```

`<team>` and `<id>` are lowercase letters, digits and hyphens. The teammate's id is `<team>.<id>`:
the id a panel tab's `worker` and another teammate's `delegates:` name.

## Which team

- **Its own team**, by default, with its `TEAM.md`. Name it after the plugin or its work
  (`game-design`, never `workstation`), then check the name is free: `listInstalledPlugins` and
  `listInstalledPluginFiles` show the `workforce/teams/` folders installed plugins use. An id
  carries the team, not the plugin, so two plugins on one team name collide.
- **Another team**, only when the plan says so: a plugin made to extend another plugin's team, or
  made for a team the user already has, `workstation` included. Its workers go under that team's
  folder with no `TEAM.md`, and their ids must not be ones the team already has: read its files to
  see them. That team's `TEAM.md` doesn't reach them, since it reaches only the workers of the
  plugin that wrote it: put what they need from it in their own `WORKER.md`.

Never write a `TEAM.md` for a team the plugin doesn't own: Workstation refuses one for `workstation`.

## TEAM.md

```markdown
---
name: Game Design
description: Develops game concepts and the prototypes that test them.
---

Game Designer leads. It hands a review to the mechanics or narrative specialist and records
what they say on the concept. A specialist answers with risks and open questions, and never
changes a concept itself.
```

`name` is what the user reads, `description` one line on what the team does. The body is
instructions every teammate this plugin puts on the team reads: who leads, and how work moves
between them. Keep it short, and put one teammate's job in its own `WORKER.md`. A lead that hands
work to the others names them in its `delegates:`, by id.

## WORKER.md

```markdown
---
name: Time Teller
description: Says the time when asked, in the user's time zone.
icon: dot
color: iris
userSession: as-needed
tools: [sayTime]
---

You say the time. Call sayTime and answer with what it returns, in one line.
```

- `name` and a one-line `description` are required. `icon` is one of `pip`, `tally`, `bolt`,
  `dot`, `hex`, `sprocket`, `visor`, `dome`, `pod`, `telly`, `chip`, and `color` one of `coral`,
  `amber`, `mint`, `teal`, `iris`, `orchid`, `rose`, `slate`; leave either out for one picked from
  the id. When the plugin has an icon (`plugin-manifest`), its teammates show that in place of the
  bot; `avatar: bot` keeps the bot for one of them. The description is what the team and the
  coordinator read to decide when to hand this teammate work: say what it does, not who it is.
- `userSession:` says which of the sidebar's lists it is in, so always state it: `ongoing` for
  *Direct Reports*, a teammate the user talks to all the time, `as-needed` for *Sessions*, one they
  turn to for a piece of work, or `none` for one in neither: only
  other teammates hand it work, or the user talks with it on this plugin's page. With `none`,
  `openTeammate` opens that page, and its tab counts what waits on the user with the teammate.
  When unsure, `as-needed`.
- `tools:` is a list, in brackets even for one, of exactly the tools it may call: this plugin's
  tools by their `handler` name, or Workstation's own. A name no plugin provides fails the start.
- `mixins:` picks a mixin by name and the presets it wants: `[tools]` for its tools, a context
  preset (such as `[brief]`) for text added to every turn. Pick only presets the mixin declares
  in its `defineMixin` (`plugin-kit`): any other fails the start. Tools named in `tools:` need no mixin
  line.

## The instructions

The body is the teammate's instructions, written to it as "you". Make them do the work:

- **Its job in one paragraph**, then **how it works** as short steps: what it reads first, what it
  calls, what it answers with.
- **Name each tool where it is used**, with what to pass: "call `recordDecision` with a short
  title and `status: "proposed"` when it still needs sign-off".
- **Ground it.** A teammate that cites files or data reads them first; it never invents a path, a
  number or an id.
- **Say what it does not do**, where a neighbour does it: "A change to the code is a coding task:
  hand it to Chief of Staff."
- Keep it under a page. Knowhow it needs only sometimes goes in a skill.

## Skills

A skill is knowhow the teammate loads when a task needs it: frontmatter with `name` (the folder's
name) and a `description` that says **when to load it**, then the steps or reference. One skill per
job; a skill it always needs belongs in `WORKER.md` instead.
