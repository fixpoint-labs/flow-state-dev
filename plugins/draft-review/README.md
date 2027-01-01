# Draft Review

Comment on a draft and get back a version that answers you. Select words, say what should change, and send all your comments at once. In the next version every change is marked, and every comment has its answer beside the words it is about.

![A memo after one round of comments: changes are marked in the text, and each comment stands beside it with its answer](screenshot.png)

What you can do:

- **Start from a reply.** Press **Review** under any long reply from a teammate, or paste a document of your own.
- **Ask for it.** Tell Chief of Staff to put a text in Draft Review, or to have Writer draft something and put it there. It arrives as a new draft.
- **Find it again.** Your drafts are listed in the left sidebar: what waits for you first, then what is in review, then what you approved.
- **Comment on words, or on all of it.** Comments stay yours until you press **Send**. You can also edit a paragraph yourself.
- **See what nobody asked for.** A change that no comment explains is marked **You didn't ask for this**, and one press undoes it. Everything that isn't marked is the same text as before, letter for letter. What you haven't looked at stays marked through the next round.
- **Settle each answer.** Accept it, reply and send it again, or undo the change. Earlier versions stay readable.
- **Approve.** An approved version is locked. Copy it, download it as Markdown, or start another round. With the Artifacts plugin installed, you can save it there too.

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/draft-review --out /tmp`
2. In Workstation, press **Plugins** in the left rail, then **Install plugin**. Add `/tmp/draft-review-1.0.0.fsd-plugin`, approve it and restart. It needs a Workstation from 1 January 2027 or later.
3. Open **Draft Review** and press **Show me a sample**. It is a made-up memo after one round of comments. Press **Next** to go through the answers.
4. For a real round, ask Writer for a one-page memo, press **Review** under the reply, comment on two or three things, and press **Send**. A new version takes about 10 to 20 seconds.

## How a round works

Your comments and the document go to a model that has no tools and sees no conversation. It gives back only the paragraphs it changes. The plugin puts those into the document and works out itself which comment each change belongs to, from where the comment's words stand. When the model says a change elsewhere was for one of your comments, you see that as its claim: **Also changed for “…”**.

The model can't look anything up. When a comment needs a fact that isn't in the document, the answer says **Needs something from you**.

It runs on the team's model: the one under **Model** in Settings. A model picked for a single teammate isn't used. When the model can't answer, the review says why and what to do.

## Good to know

- Your reviews are yours: other users of the same Workstation don't see them.
- The new version is a review of its own. It doesn't change the teammate's conversation.
- A review holds up to 60,000 characters and 60 unsent comments. It keeps 20 versions, always including the first and the approved one.
- What a round sends to the model stays in Workstation's own log in the project, also after you delete the review.
- If Workstation stops while a version is being written, your comments come back as unsent after about a minute.
- On the keyboard: Up and Down go through paragraphs, Enter comments on one, E edits it, and Ctrl or Cmd with Enter saves.
- It adds one teammate, Draft Review, in a team of its own. The sidebar leaves it out, because its drafts are on the page. It runs no model and has no tools: it opens the text of a task or a message as a new draft. Your own teammates get no tool; Chief of Staff gets one line that says how to hand a text over. Removing the plugin takes both away.

## Remove it

Press **Plugins** in the left rail, open Draft Review's menu and choose **Remove**. Copy or download what you want to keep first.

## For other plugins

Its flow is `draft-review`. The action `open` with `{ title, text, by, source: { kind, id } }` starts a review and answers with its `id`; the same source with the same words gives the same review. `by` is the writer's name, as people read it. The view `document` with `{ id, version? }` reads a version's Markdown and says which version is approved.
