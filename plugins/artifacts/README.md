# Artifacts

Your teammates write briefs, build small apps, design screens and draw diagrams, and then the conversation moves on and they are gone up the page. Artifacts keeps them: every version, shown as what it is, ready to compare, change and take elsewhere.

![A launch brief open in Artifacts, with what changed between two versions](screenshot.png)

## What it does

- **Keep it from any reply.** Under a reply worth keeping there is *Save to Artifacts*. When the same conversation gives you a newer one, you can save it as the next version instead.
- **Have something made.** Say what you want in the box at the top of the page. Pick a kind under it, or leave that to Maker.
- **Find it again.** Under the box is a gallery that shows what each artifact looks like, the newest first. An app runs in it for two seconds and then stands still. The left sidebar lists the names by kind, newest first, and searches titles and contents.
- **See it as what it is.** A document is typeset, with a list of its headings. An app runs, at the width of a phone or a desktop. A screen design lays its screens out side by side, at the size of a phone and of a desktop. A drawing is drawn. *Full window* gives any of them the whole window; Esc brings the rest back.
- **See what changed.** Compare any two versions word by word, or side by side. Two versions of an app run next to each other, and two of a design are compared screen by screen, with the unchanged ones left out.
- **Work on it with Maker.** Every artifact has its own conversation with Maker, a teammate that comes with the plugin. It stands beside the artifact, and it is still there when you come back. Say what should be different, and Maker saves a new version with a line on what it changed; each version is one press away in the conversation, and so is what changed in it. Look at an older version while you write, and Maker knows you mean that one. In a design you can open one screen and change that. If you saved something while Maker worked, it starts again from yours. Nothing is ever overwritten, and any older version can be made the newest again.
- **Comment on a document's words.** Select a few words and press *Comment*. They wait in the *Comments* tab: write as many as you like and send them at once, with anything you want to say about the whole document. The next version answers each one beside its change, with the words that went and the words that came: changed, left as it was and why, or a question back to you. A change you didn't ask for says so, and *Undo* takes out any single change. Everything that isn't marked is the same text, letter for letter.
- **Use the subscription you have.** When Claude Code, Codex or Cursor is set up on this machine, Maker has it make anything new and any large change, so that the long writing runs on that account and not on Maker’s own model. Maker gathers the facts, hands over, checks what comes back and puts small things right itself. You see who is making it and for how long, and can open the work or stop it. With none of them set up, Maker makes everything itself.
- **Make another like it.** *More*, *Save as template* keeps what makes an artifact work: its look, layout, controls and approach, apart from its subject. A model describes it, and you change the words before they are saved. Chief of Staff then knows the template and uses it when it fits what you ask for, or you press it yourself at the bottom of the page.
- **See what Maker is doing.** The page shows each conversation where Maker is at work, waits for your answer or failed, and the tasks your teammates gave it. A conversation opens beside its artifact. A task opens like any task in Workstation.
- **Keep the model that made it.** Each version says which model made it, whatever Maker runs on now, and a template makes the next one on that model. When it is off or has no key, you are told and choose another. A version a coding agent made says which agent, and a template of one is made by a coding agent again.
- **Take it with you.** *Export* gives a document as a PDF, a Word file, a web page or Markdown, or copies it with its formatting; an app as one HTML file that runs in any browser; a screen design as a PDF with a page for each screen, or a web page; and a drawing as a PDF, PNG or SVG. A PDF is saved from the print window.

## Try it in two minutes

1. Open **Artifacts** from the left rail and press **Show me a sample**. Open the launch brief and press **Compare**.
2. Go back, open the plan calculator, and try it as a phone would show it. Open the booking screens to see a design. **Remove sample** clears all of it.
3. Type "a one-page brief from this folder's README" in the box at the top, press Enter, and open it when Maker is done.
4. Write a change to Maker in the conversation beside it, and press **See what changed** when the new version is there.
5. Select a few words in it, press **Comment**, and say what should be different. Press **Send your comment to Maker**, and see its answer beside the change.

## Good to know

- An app runs in a closed box: it can't see Workstation or your other artifacts, and nothing loads from the web. A link you press in one shows where it leads, and opens in your browser when you say so. Pop-up messages and downloads don’t work in it. An app stuck in an endless loop can still freeze the window; reload, and it stays paused until you say so.
- One gap is left in the box. A browser may look up the name of a site before the box refuses to go there, so hostile code could pass on a few letters that way.
- It holds 300 artifacts, the newest 30 versions of each, and 200,000 characters a version. Maker can read and change any of it: in a long one it goes to the part that matters and writes only what changes.
- It holds 30 templates. A template keeps its own copy, so deleting the artifact doesn’t harm it. When Chief of Staff picks a template whose model you turned off in Settings but still have a key for, it is made on that model.
- 40 comments on a document can wait at once. They stay with your data and wait until you send them, also when a newer version comes. Answers stay with the version that gave them.
- A coding agent signed in with an API key instead of a subscription is charged for each use. Maker doesn’t tell the two apart. Ask it to “make it yourself” and it will.
- A coding agent works in an empty folder of its own, gets a copy of what it changes, and sees of your project only what Maker writes down for it. If you save a version while it works, both are kept, and Maker puts your changes into the newer one.
- A diagram in a document written as Mermaid is kept as its source. Ask Maker to draw it instead.
- A game made in the Game Design plugin can be kept too: export it as a web page there and add the file here.
- Artifacts belong to one user, on the machine Workstation runs on.

## What an app keeps

An app's `localStorage` is kept for that artifact, for you, so what you enter in it is there after a reload, in a new session and after Workstation restarts. It is text, and keys and values together may be 200,000 characters. An app that tries to keep more gets the error a full browser storage gives, and the page says so. What it had saved stays.

- **A new version opens onto the same data**, and so does going back to an older one. A version that changes how it writes its data has to read what the last one wrote. Maker is told so.
- **Only the artifact's own page, on its newest version, keeps what an app changes.** An older version, a comparison and a preview start on a copy to read, and say *Changes here aren’t saved*. A gallery picture starts on nothing.
- **Start fresh**, in the strip above an app, forgets everything it saved after asking. The versions stay.
- **Deleting the artifact deletes its data.** An exported app, and a template made from one, start empty.
- `sessionStorage` is still only for the run. Two windows of one app merge by key, and one shows the other's changes when it next starts.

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

## Add a panel beside an artifact

Fill the slot `artifacts.beside` with `{ title, kind?, entry }`, where `kind` is the kind it is for. Its component gets a tab beside the artifact, next to *Maker* and *Versions*, and gets `{ artifact, version, content, drawn, ask, show }`: the artifact with its versions, the version on screen and its content, a ref to where it is drawn, `ask` to write a request to Maker for the user to send, and `show` to bring its own tab up, such as when the user presses a mark it made in the document.

## Save from another plugin

A plugin can also save one: run the action `save` of the flow `artifacts` with `{ title, kind, content, note, artifact?, newest?, by?, session? }`: `artifact` is the id of the one this is the next version of, `newest` the number of the version you started from, so that a newer one is never saved over, `by` a teammate’s id, `model` the model that wrote it, and `session` any name you want to find it by later in the view `list`. It answers `{ ok, id, version }`, or `{ ok: false, said }` with the reason; `code` is `"gone"` when `artifact` was deleted.

Your kit’s server can do the same with no page open, on a schedule for example, with a block of its own:

```ts
dispatcher({ name: "keep", flowKind: "artifacts", action: "save", inputSchema, session: { key: () => "reports" }, wait: true })
```

With `wait` the answer comes back as `output`, and the action it runs in needs `durable: true`. Without Artifacts installed it throws a `DispatchRefusedError` with the code `flow-not-found`.
