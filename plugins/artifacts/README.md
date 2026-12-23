# Artifacts

Your teammates write briefs, build small apps and draw diagrams, and then the conversation moves on and they are gone up the page. Artifacts keeps them: every version, shown as what it is, ready to compare, change and take elsewhere.

![A launch brief open in Artifacts, with what changed between two versions](screenshot.png)

## What it does

- **Keep it from any reply.** Under a reply worth keeping there is *Save to Artifacts*. When the same conversation gives you a newer one, you can save it as the next version instead.
- **See it as what it is.** A document is typeset, with a list of its headings. An app runs, at the width of a phone or a desktop. A drawing is drawn.
- **See what changed.** Compare any two versions word by word, or side by side. Two versions of an app run next to each other.
- **Ask for a change.** Say what should be different, and Maker, a teammate that comes with the plugin, saves a new version with a line on what it changed. In a document you can select a few words and press *Change this part*. Nothing is ever overwritten, and any older version can be made the newest again.
- **Take it with you.** Copy a document with its formatting into a mail or an editor, print it or save it as a PDF, or download the file: Markdown, HTML, SVG or PNG.

## Try it in two minutes

1. Open **Artifacts** from the left rail (from the sidebar, in a Teammates without plugin pages) and press **Show me a sample**. Open the launch brief and press **Compare**.
2. Go back, open the plan calculator, and try it as a phone would show it. **Remove sample** clears all of it.
3. Press **Ask for something**, say "a one-page brief from this folder's README", and open it when Maker is done.
4. Type a change under **Ask for a change**. Compare the two versions when it is there.

## Good to know

- An app runs in a closed box: it can't see Teammates or your other artifacts, and nothing loads from the web. What it stores is forgotten when it restarts, and pop-up messages and downloads don’t work in it. An app stuck in an endless loop can still freeze the window; reload, and it stays paused until you say so.
- One gap is left in the box. A browser may look up the name of a site before the box refuses to go there, so hostile code could pass on a few letters that way.
- It holds 300 artifacts, the newest 30 versions of each, and 200,000 characters a version. Maker works on up to 60,000 characters.
- Artifacts belong to one user, on the machine Teammates runs on.

## Add a kind

Another plugin can add a kind of artifact by filling the slot `artifacts.kinds`. Its kit says how a teammate writes one and which component draws it:

```ts
requires: [{ kitName: "artifacts", slots: { kinds: "artifacts.kinds" } }],
contributes: () => ({
  "artifacts.kinds": {
    table: { title: "Table", extension: "csv", mime: "text/csv", about: "Comma-separated values, one record a line.", entry: ui("table.tsx") },
  },
}),
```

The component gets `{ content, title, version, onProblem }`. Name `artifacts` in your `peerDependencies` too. Versions, comparing, asking for a change and downloading come with it.

A plugin can also save one: run the action `save` of the flow `artifacts` with `{ title, kind, content, note, artifact? }`. It answers `{ ok, id, version }`, or `{ ok: false, said }` with the reason.
