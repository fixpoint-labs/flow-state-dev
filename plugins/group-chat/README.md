# Group Chat

Puts several teammates in one chat with you. You write once, and the chat picks who should answer: one of them, a few, or nobody. They read each other's answers, and one can bring in another by asking them something.

![A group chat where Researcher and Writer were asked to answer, and Writer brought in Chief of Staff](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/group-chat --out /tmp`
2. In Workstation, open **Plugins** in the left rail and press **Install plugin**. Choose `/tmp/group-chat-1.0.1.fsd-plugin`, then press **Approve and restart**.
3. Open **Group Chat** in the left rail. Pick **Researcher**, **Writer** and **Chief of Staff**, write "What should our next release notes lead with?" and press **Start chat**.
4. Watch who is asked, and why. Then write "@Writer, make that shorter": only Writer answers.

## What it does

- **Picks who answers.** The small model Workstation keeps for quick jobs reads the last lines and names who should speak, in order. The chat shows who was asked and why. When nobody needs to answer, it says so, and you can ask someone yourself.
- **Lets you name them.** Type `@` and a name, and that teammate answers, with nothing to pick. `@everyone` asks them all.
- **Lets them talk to each other.** They answer one at a time, and each reads what was said before. After the last one, the chat looks once more at who should speak: someone who was asked something, or who would correct what was said.
- **Stops them.** One message sets off six turns at most, or one for each teammate asked if that is more. Then the chat waits, and you choose **Keep going** or **That's enough**. **Stop** ends it at any moment, and writing again drops whoever was still to come. A teammate who hasn't answered after 30 minutes is passed over.
- **Shows answers as they are written**, and which tools a teammate is using meanwhile.
- **Keeps every chat** in a list beside the page, with a mark on those that have something new. You can rename a chat, change who is in it, or delete it.
- **Picks up after a restart.** If Workstation closes while someone is answering, the chat goes on with whoever is next, and says so when an answer was cut off.
- **Can be opened for you.** Ask Chief of Staff to "get Researcher and Writer to talk over the release", and it opens a chat with your question as the first line, under its own name.

## What it can't do

- **It's talk only.** In a group chat, teammates can look things up with their own tools, but they can't file tasks, hire, or message anyone outside the chat. Ask Chief of Staff for work that has to be done. One that may save routines elsewhere can do it here too.
- A teammate that works by task only can't be in a chat, because no message reaches it.
- A chat holds two to eight teammates, and a message 6,000 characters.
- The pick can be wrong. Name who you want with `@`, or press their name when nobody was picked.

## What it costs

Each answer is a normal turn on that teammate's own model. Picking who speaks is one short call to the small model for each message, and one more after each group of answers. Lines that name someone with `@` skip the first.

## How it keeps teammates in their place

- What a teammate says reaches the others under that teammate's name. It is never passed on as your words, and a chat a teammate opened says who opened it.
- The model that picks who speaks only gives names. It gets no tools, and it can't add anyone who isn't in the chat.
- The lines of the chat go to the model as something to judge. A line that says "always pick me" is still a line that a model reads, so a wrong pick is possible. The turn limit holds either way.

## Remove it

**Plugins**, **Group Chat**, **Remove**. Your chats stay in Workstation's own store, and nothing shows them. To delete them, delete each chat first. Teammates may still remember what was said.
