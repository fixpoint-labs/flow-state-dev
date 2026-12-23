# The Office

A drawn office where every teammate has a desk. You see who is working, who is stuck and who needs you, and you see work pass between them.

![Chief of Staff and Researcher at work with their lamps on, while two papers fly to Plugin Manager and Writer](screenshot.png)

## Try it in two minutes

1. Pack it, from `packages/teammates`: `node bin/teammates.mjs pack ../../plugins/the-office --out /tmp`
2. In Teammates, open **Settings**, then **Plugins**. Add `/tmp/the-office-1.0.0.fsd-plugin`, approve it and restart.
3. Press **The Office** in the sidebar. **Watch a sample** plays 25 seconds with an invented team.
4. Press the request it suggests, a welcome note for a tea shop, then **Hand it over**. The paper lands on Chief of Staff's desk, the work goes out to Researcher and Writer, and each lamp comes on as its paper arrives. When it is through, Chief of Staff's desk opens with the answer. Your own requests work the same way.

## What a desk tells you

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

Everything drawn comes from your team and its tasks as they are now. The office makes nothing up and stores nothing about your team. In a narrow window the desks become a list. More than nine teammates get more floors.

## Remove it

**Settings**, **Plugins**, **Remove**. Nothing is left behind but two small settings in your browser: the size you last used, and a request you hadn't sent.
