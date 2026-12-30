# My Work

One place for the work you hand to your team. It shows what needs you, what is ready to read and what is under way, whichever conversation it is in.

![A question to answer, then a finished piece of work with its answer, who made its two pieces, and what you can do with it](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/workstation`: `node bin/flow-state.mjs pack ../../plugins/my-work --out /tmp`
2. In Workstation, open **Settings**, then **Plugins**. Add `/tmp/my-work-1.5.0.fsd-plugin`, approve it and restart.
3. Open **My Work**, the briefcase on the left rail. Press the request it suggests, a welcome note for a tea shop, then **Hand it over**.
4. Hand over a second one while the first is under way. Each shows its pieces, who has them and how far along they are.
5. When an answer comes back, read it under **Ready for you**. Press **Ask for a change** to send it back, or **Done** to put it away.

Nothing to hand over yet? **Watch a sample** shows the list with an invented team: answer its question and the work carries on. Its **Office** tab plays 25 seconds of the drawn office. Nothing is sent, and one press removes it.

## The list of work

| Part | What is in it |
| --- | --- |
| Needs you | Every question and approval from your team, with a box to answer it there, and how many tasks wait behind it. **Skip** lets a teammate go on without your answer, where it can |
| Ready for you | Each finished request with its answer. One line says who made the pieces, and opens to show them and their results. Any that failed stay in sight with the reason. **Mark all done** puts several away at once |
| Set aside | Questions you put away with **Set aside**, and those of teammates who are no longer on your team. **Bring back** returns one of yours. They stay open in Workstation |
| Under way | Each open request, its pieces, and a warning when one has stopped responding |
| Earlier | What you marked as done in the past week |

A long question or answer is folded to one line, marked **Summary**, with the whole text one press away. The line is written once by the model for small helper jobs in **Settings**, which gets the text and no tools. Until it is there, or when that model can't be reached, you see the first words instead. Markdown, tables, code and changes to code are drawn as they were meant.

A change you ask for, and a failed piece you ask to have sorted out, stay on the card of the request. The new answer takes the place of the old one there.

A request counts as finished once all its pieces are through and the answer is written. It covers the past week and the twelve conversations with the latest work, and reads back up to 3,000 entries in each. What is older is left out.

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

**Settings**, **Plugins**, **Remove**. On the server My Work keeps only the summaries, the newest 400, for you alone. The long texts it sent to the helper model are also in Workstation's own log, as with any model call. Your browser keeps what you marked as done or set aside, the requests you made here, words you hadn't sent, and the view and size you last used. Another browser therefore shows finished work as unread. An answer that needed no tasks shows only in the browser you asked from, as it may as well be a chat. One that couldn't be answered shows everywhere for a day.
