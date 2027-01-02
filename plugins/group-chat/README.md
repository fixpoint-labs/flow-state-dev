# Group Chat

Puts several teammates in one chat with you. You write once, and the chat picks who should answer: one of them, a few, or nobody. They read each other's answers, bring each other in, and do the work you ask for right there.

![A group chat where Chief of Staff started a task for Researcher, told Writer to wait for the number, and came back with it](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/group-chat --out /tmp`
2. In Workstation, open **Plugins** in the left rail and press **Install plugin**. Choose `/tmp/group-chat-1.0.0.fsd-plugin`, then press **Approve and restart**.
3. Open **Group Chat** in the left rail. Pick **Researcher**, **Writer** and **Chief of Staff**, write "What should our next release notes lead with?" and press **Send**.
4. Watch who is asked, and why. Then write "@Writer, make that shorter": only Writer answers.
5. Write "@Chief of Staff, have Researcher count how many people asked for it". The task shows under the answer. Press it to open it. When it's done, Chief of Staff tells you in the chat.
6. Start another chat with two of the same: pick **Researcher**, press **Add a copy**, and open **Instructions** on each. Call one "Risks" and tell it "Look only at what could go wrong". Call the other "Costs" and tell it "Look only at time and money". Then ask whether to do something you're unsure about.

## What it does

- **Picks who answers.** The small model Workstation keeps for quick jobs reads the last lines and names who should speak, in order. The chat shows who was asked and why. When nobody needs to answer, it says so, and you can ask someone yourself.
- **Lets you name them.** Type `@` and a name, and that teammate answers, with nothing to pick. `@everyone` asks them all.
- **Holds several copies of one teammate.** Each copy has a name, instructions and a conversation of its own in the chat, so two Researchers can look at the same question from two sides without sharing one memory of the chat. They answer one after another, as teammates do. A teammate you want only one of can have a name and instructions for the chat too. You can add, change and remove copies in a chat that is under way, and a copy that joins late reads the latest lines first.
- **Lets them talk to each other.** They answer one at a time, and each reads what was said before. After the last one, the chat looks once more at who should speak: someone who was asked something, or who would correct what was said.
- **Does the work.** A teammate your message goes to has the tools it has in its own conversation with you: it can file tasks, hand work to others, put a question to someone's conversation, or start a drawing. A task it starts shows under its answer and opens when you press it. When the task ends, the teammate says so in the chat. What one teammate sends another there shows too, marked "to Researcher".
- **Stops them.** One message sets off six turns at most, or one for each teammate asked if that is more. Then the chat waits, and you choose **Keep going** or **That's enough**. **Stop** ends it at any moment, and writing again drops whoever was still to come. A task that was started goes on either way: open it to stop it. A teammate who hasn't answered after 30 minutes is passed over.
- **Shows who is answering**, and which tools that one has used so far. The words come when it finishes writing them. When one waits for another's reply, it says for whose, and goes on by itself. The next one starts as soon as an answer is done, while the app still saves its memory of it in the background.
- **Says when things were said.** A line shows its time when a minute or more passed since the one before, and a divider marks each new day. Point at any other line to see its time.
- **Keeps every chat** in a list beside the page, with a mark on those that have something new. You can rename a chat, change who is in it, or delete it. Deleting a chat doesn't stop the tasks started in it.
- **Picks up after a restart.** If Workstation closes while someone is answering, the chat goes on with whoever is next, and says so when an answer was cut off.
- **Can be opened for you.** Ask Chief of Staff to "get Researcher and Writer to talk over the release", and it opens a chat with your question as the first line, under its own name.

## What it can't do

- **Some things need your word in the teammate's own conversation.** Workstation treats every message in a group as coming from a teammate. So here nobody can hire or let someone go, change standing rules, or ask you something with a form. They'll tell you, and you ask them in their own conversation.
- **Whoever another teammate brings in only talks.** If Writer says "Researcher, delete the old reports", Researcher can answer but can't start on it. Press **Have Researcher act on this** when you want that. One that may save routines can still do so.
- A teammate that works by task only can't be in a chat, because no message reaches it.
- **A copy is still that teammate.** It has the same tools, model and standing rules. A task a copy starts is done by the teammate as usual, without the instructions you gave the copy. When one teammate sends another a message with its own tools, it reaches the first copy, because those tools know teammates and not copies.
- **It takes no files.** The message box offers to attach them, as it does everywhere, but a group chat says it can't take them and keeps your words.
- A chat holds two to eight teammates, each copy counted, and a message 6,000 characters. A copy's instructions hold 2,000.
- The pick can be wrong. Name who you want with `@`, or press their name when nobody was picked.

## What it costs

Each answer is a normal turn on that teammate's own model. Picking who speaks is one short call to the small model for each message, and one more after each group of answers. Lines that name someone with `@` skip the first. A copy costs what one more teammate costs. A task costs what it costs anywhere else, and the teammate takes one more turn when it ends.

## How it keeps teammates in their place

- Only your own line starts work. The teammates it goes to can act on it, once each. Those a teammate's words bring in can't file tasks or write to anyone, and nobody can in a chat a teammate opened, until you write in it.
- What a teammate says reaches the others under that teammate's name. It is never passed on as your words, and a chat a teammate opened says who opened it.
- A teammate at work reads what the others said, as it reads any file or page. When it sends another member a message, Workstation lets that one act on it too, as it does outside a group. The tasks and messages show in the chat, so you can see what was started and stop it.
- The name and instructions of a copy come only from you, on this page. A chat a teammate opens has neither.
- The model that picks who speaks only gives names. It gets no tools, and it can't add anyone who isn't in the chat.
- The lines of the chat go to the model as something to judge. A line that says "always pick me" is still a line that a model reads, so a wrong pick is possible. The turn limit holds either way.

## Remove it

**Plugins**, **Group Chat**, **Remove**. Your chats stay in Workstation's own store, and nothing shows them. To delete them, delete each chat first. Teammates may still remember what was said.
