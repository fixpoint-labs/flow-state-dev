---
name: plugin-workers
description: Write a plugin's teammates as files, a WORKER.md and its skills, with the tools and mixins it may use and instructions it can follow.
---

# A teammate, as files

A plugin's teammate is a folder with a `WORKER.md`, and skills beside it:

```
workforce/teams/teammates/workers/<id>/WORKER.md              joins the team as teammates.<id>
workforce/teams/teammates/workers/<id>/skills/<skill>/SKILL.md
```

`<id>` is lowercase letters, digits and hyphens. The teammate's id is `teammates.<id>`: the id a
panel tab's `worker` names to show only on its panel.

## WORKER.md

```markdown
---
name: Time Teller
description: Says the time when asked, in the user's time zone.
icon: dot
color: iris
tools: [sayTime]
---

You say the time. Call sayTime and answer with what it returns, in one line.
```

- `name` and a one-line `description` are required. `icon` is one of `pip`, `tally`, `bolt`,
  `dot`, `hex`, `sprocket`, `visor`, `dome`, `pod`, `telly`, `chip`, and `color` one of `coral`,
  `amber`, `mint`, `teal`, `iris`, `orchid`, `rose`, `slate`; leave either out for one picked from
  the id. The description is what the team and the
  coordinator read to decide when to hand this teammate work: say what it does, not who it is.
- `tools:` is a list, in brackets even for one, of exactly the tools it may call: this plugin's
  tools by their `handler` name, or Teammates' own. A name no plugin provides fails the start.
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
