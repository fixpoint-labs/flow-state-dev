# Fact Stamp

You and a teammate write a proposal, a brief or a report. It goes through five versions, the numbers move, and by the end nobody can say which of them came from the contract and which from thin air. Fact Stamp stands beside the document while you work on it, traces every fact to where it came from, and checks that the source really says so.

![A pilot proposal with its facts beside it: one says 60 days where the call notes say 30](screenshot.png)

It works on documents kept by the **Artifacts** plugin, so install that one first (1.11.0 or newer).

## What it does

- **Knows where each fact came from.** It looks in the files the teammate read and the pages it opened in the conversations that made the document, in what you said there, and in sources you add. Every fact is listed under its source, with the exact sentence.
- **Checks that the source says it.** A fact is *backed* when its source states it, *disputed* when the source says otherwise, and *without a source* when nothing speaks about it. The facts are marked in the document too. Press one to see why.
- **Follows the document.** When you or a teammate saves a new version, only the changed sentences are checked. For each fact you see which version it came in with, who wrote it, and what stood there before.
- **Puts it right.** *Correct it* swaps in what the source says and saves that as a new version. It never saves over a version somebody else made meanwhile. For the rest, *Ask Maker* writes the request for you to send, or you keep a fact as it is and note why.
- **Hands it on.** *Copy with sources* gives the document with numbered sources, and a list of what isn't confirmed.

## Try it in two minutes

1. Ask Maker for a one-page summary of a file in your project, and open it in Artifacts.
2. Watch **Facts** at the right. Press a fact in the document to see the sentence behind it.
3. Press **Edit**, change a number, and save. The fact turns red, with a way back.

The same list is in the **Facts** tab beside the conversation a document came from. There, a fact opens in a sheet next to the tab.

## Good to know

- It checks a new version by itself while its list is on screen, and never when it isn't. That uses your models: one question for every 20 changed sentences, and one for each passage found. A document with more than 60 sentences asks first.
- Two models take part. The team's model finds facts and passages. Then code looks whether each passage stands in the source word for word, and drops it when it doesn't. The model set for “Small helper jobs” in Settings decides what a passage means. If that is also the model that wrote the document, the list says so.
- Models make mistakes. *Backed* means a source says it, not that the source is right, and a fact can be missed. Read the sentence before you rely on it.
- A fact can rest on several lines that stand together, such as three entries of a log. When its proof is spread over different places of a source, it counts as without one.
- It doesn't search the web by itself. A fact without a source isn't wrong; nothing the document was made from speaks about it.
- What a teammate says is no source, also when it hands work to another teammate, and neither is the answer of a connected tool or a command yet. Add that text as a source.
- PDF and Word files need their text pasted. It follows the first 400 sentences of a document, and looks in the newest 300,000 characters of what was read and said.
- In an older browser the facts aren't marked in the document. The list has them all.
