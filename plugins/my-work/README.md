# My Work

One place for the work you hand to your team. It shows what needs you, what is under way and what was completed, whichever conversation it is in. Finished work moves out of the way by itself, and **History** tells what changed since yesterday, last week or last month.

![An answer that asks for a decision, with its buttons under it, beside a short list of work that was completed](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/my-work --out /tmp`
2. In Workstation, open **Plugins** on the left rail and press **Install plugin**. Choose `/tmp/my-work-1.0.0.fsd-plugin`, approve it and restart.
3. Open **My Work**, the briefcase on the left rail. Press the request it suggests, a welcome note for a tea shop, then **Hand it over**.
4. Hand over a second one while the first is under way. Each shows its pieces, who has them and how far along they are.
5. When an answer comes back, it is marked **New** under **Recently completed**. Press it to read it, and **Ask for a change** to send it back. There is nothing to put away.

Nothing to hand over yet? **Watch a sample** shows the list with an invented team: answer its question and the work carries on. Its **Office** tab plays 25 seconds of the drawn office. Nothing is sent, and one press removes it.

## The list of work

| Part | What is in it |
| --- | --- |
| Needs you | Every question and approval from your team, with a box to answer it there, and how many tasks wait behind it. Also what other plugins have for you, such as a pull request that is ready to merge, each with a button that opens it there. **Skip** lets a teammate go on without your answer, where it can |
| Worth a look | Finished work that still wants something from you: its answer asks you to decide or do something, and the card shows that sentence; a piece failed and nothing was done about it, or no answer came back. Also anything you kept there. **Done** moves it to the completed ones, and **Mark all done** moves them all |
| Set aside | Questions you put away with **Set aside**, and those of teammates who are no longer on your team. **Bring back** returns one of yours. They stay open in Workstation |
| Under way | Each open request, its pieces, and a warning when one has stopped responding |
| Recently completed | Everything else that ended in the past week, cancelled work too, a line each. Press one for its answer, who made its pieces and their results. **Keep in sight** moves it to **Worth a look** |

A long question or answer is folded to one line, marked **Summary**, with the whole text one press away. The line is written once by the model for small helper jobs in **Settings**, which gets the text and no tools. The same model picks the sentence in an answer that asks something of you. It counts only when that sentence stands in the answer word for word and is a question, an instruction or says that it waits for you. That check knows English; in another language only a question passes. Until the model has read an answer, or when it can't be reached, you see the first words, and the answer is under **Recently completed**. Markdown, tables, code and changes to code are drawn as they were meant.

A change you ask for, and a failed piece you ask to have sorted out, stay on the card of the request. The new answer takes the place of the old one there.

Leave the page and come back, and the list is as you left it: the same cards open, as far down as you were. It reads again only what changed. That lasts while the app stays open in the tab; a reload reads the list anew.

A request counts as finished once all its pieces are through and the answer is written. It covers the past week and the twelve conversations with the latest work, and reads back up to 3,000 entries in each. What is older is left out.

## The history

Press **History** to see what your team decided, finished, stopped and failed since **Yesterday**, in the last **7 days** or in the last **30 days**.

- **For a stand-up or a weekly review,** press **Copy as an update** and paste it into a message or a document. The copy also lists what is under way and what waits on you.
- **"When did we decide that?"** Type a word or two. The search covers your messages, your answers, open questions and tasks of the last 30 days, and a teammate's name works too.
- **"Why did this fail?"** Each failed task shows what was said in it before it failed, up to three things. The record can't tell which of them mattered, so none is picked.
- Press a task's title to open it.

It is put together from what your conversations recorded, so it goes back to before you added My Work. A deleted conversation takes its part with it. "Decided" means a question was settled: your answers, a yes or a no, a review's verdict, and a teammate's answer to a question that was for you, under that teammate's name. What you told a teammate about a task is listed apart. If a conversation can't be read, the page says so, and so does the copied update. The first time you open it in a while it reads every conversation of the past month, up to 5,000, and says how far it is.

It took over these parts from the Time Machine plugin. You can remove that one, or keep both: they read the same conversations and don't get in each other's way. The slider, a past day as it stood, and the links you made between a failure and its cause are only in Time Machine.

## Put something in it from your plugin

My Work shows what any plugin has for the user under **Needs you**. A plugin doesn't need My Work for it, and stores nothing twice: My Work reads its items while it is open.

1. Point your tab's count at a view named `needsYouCount`: `waiting: "<flow>/needsYouCount"` on your page or sidebar.
2. Give the same flow a view named `needsYou` (scope `user`, no input) that answers a list of these:

| Field | What it is |
| --- | --- |
| `id` | The same for as long as it stands. Use a new one when the same thing comes up again, because one the user set aside stays there |
| `title` | What it is, in up to 200 characters |
| `why` | Why it needs the user, in up to 300 characters |
| `item` | What to open on your page, as in `openPage(page, item)` |
| `page` | Optional: another page than the one your tab opens |
| `from` | Optional: the first day to show it, as `2026-12-31`, in the user's own time zone |

An item goes when your view stops answering it. My Work reads the view again whenever the records behind it change, draws the words as plain text, and shows at most 50 items from each plugin.

## The office

Press **Office** to see the same team as a drawn office, one desk each.

| You see | It means |
| --- | --- |
| Lamp and screen on | A task of its is running, or it is writing a reply |
| Lamp on and a **?** | It needs you. Press the desk to answer, or to say yes or no |
| Awake, lamp off | It waits for others, or its task is on hold. Dashed lines lead to the desks that have its work |
| A red **!** | Its last task failed in the past day. Press the desk to read why and to ask for help |
| A green check | It just finished a task, or it has your answer |
| "Not responding" | Its task says it is running, but nothing has moved for two and a half minutes |
| Asleep | Free |

Press any desk to see what it is on and for how long, what comes next, what it finished, and to write to it. A paper flies when a teammate hands over a task, and back when the task is done.

Everything here comes from your team, its tasks and its conversations as they are now. In a narrow window the desks become a list. More than nine teammates get more floors.

## Remove it

On the **Plugins** screen, open My Work and remove it. On the server My Work keeps only the summaries, the newest 400, for you alone. The long texts it sent to the helper model are also in Workstation's own log, as with any model call. Your browser keeps what you marked as done, kept in sight, opened or set aside, the requests you made here, words you hadn't sent, and the view and size you last used. It also keeps the list as you last saw it, with the answers in it, and what History last read, so that My Work opens on those and reads the newest behind them. Only the last user's is kept there, and a list more than 8 days old isn't used. Another browser therefore shows again what you were done with. An answer that needed no tasks shows only in the browser you asked from, as it may as well be a chat. One that couldn't be answered shows everywhere for a day.
