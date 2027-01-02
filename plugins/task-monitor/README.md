# Task Monitor

Finds out where task handling goes wrong. It watches how your teammates file tasks, close them and bring up their results, keeps a page of the problem areas, and traces any one of them to the step where it went wrong. Its teammate, **Session Analyst**, does the same for any conversation, and recommends what to change.

![Task Monitor's page: problem areas and a finding](screenshot.png)

## Try it in two minutes

1. Open **Task Monitor** on the left rail and press **Check the last 30 days**. It reads your past conversations, from before the plugin was added too.
2. Open a problem area and press **Find out why** on one problem. A model reads that stretch of the conversation and the teammate's own instructions, and shows what happened, where it went wrong and why.
3. If it suggests a rule, edit it and press **Add rule**. It joins that teammate's standing rules. The page then counts how often the problem came up before and since.

When a reply isn't right, press **Look into this** under it and say what was wrong, without leaving the conversation.

## Talk to Session Analyst

Its conversation is beside the page, and there is one: it goes on each time you come back. On a small window, press **Session Analyst** to switch to it. It isn't on your team list.

Tell it what bothered you, in your own words: "Writer's announcement had the wrong date in it. Where did that go wrong?" It finds the conversation, reads it back to the line that made the rest happen, and checks the cause where it lives: in the teammate's instructions, or in the code of the project that's open. When your teammate did handle it right, it says so. When the answer is somewhere it can't read, such as Linear, it asks the teammate who owns that and tells you what came back. Chief of Staff can hand it such a question too.

What it recommends comes as a card in the conversation and under **What was found out** on the page. Press the card and the page opens it, with the whole story and its buttons:

- **Ask about it** puts your next message about that finding.
- **Add rule** puts a standing rule in place for that teammate.
- **Log an issue** hands it to the teammate of a connector that can make issues, such as Linear. You see the button only while one is connected.
- **Make the fix** gives it to a coding agent. The change stays on a branch on your computer until you accept it. You see the button only when a coding agent is ready and the recommendation names files of the open project.

Nothing is logged or fixed until you press. Session Analyst itself has no tool that changes anything: whatever a conversation or a web page in it says, all it can do is read, ask another teammate a question, and write down a recommendation. The teammate it asks can't file a task or pass the question on while it answers.

## What it looks for

| Area | Spotted when |
| --- | --- |
| Tasks nobody needed | the same work was filed twice, a task was cancelled within ten minutes, or a check judged it not needed |
| Things left open | a failed task has no follow-up, a question still waits after you moved on, a task is open for two days, or "close that" closed nothing |
| Brought up too late | a result was mentioned more than five minutes after the task ended or after you had written again, or never |
| Says it again | a task's ending made the teammate repeat an earlier answer |
| Refused or broken | a task tool said no |

Your own words count too: "I didn't ask for that" or "you already said that" is noted as a problem. These are matched by simple patterns in English, so some are missed. **Not a problem** takes a wrong one off the list.

## Good to know

- **It watches while it's closed.** After each turn a hook looks at the conversation and notes what it finds. No model runs for that, and none of your other teammates gets a new tool.
- **It keeps a copy of your conversations to read.** The newest 80, up to 300 lines each, long lines cut, stored with your other Workstation data. A copy goes when you delete the conversation and next open Task Monitor.
- **Reading code can use your coding agent.** For a question that takes following the code, Session Analyst asks Claude Code, Codex or Cursor, whichever you are signed in to, held to reading only. That runs on your own account there. With none signed in, it reads the files itself.
- **A question goes to the teammate's model too.** Session Analyst is told to ask only for the facts it needs, and never to paste lines from a conversation. That is an instruction to it, not something the app checks.
- **On the page, two things use a model, and only when you press them.** Finding out why uses the model you set for reasoning. Checking whether tasks were needed uses the one for small jobs, 25 tasks at a time. The conversation's words and the teammate's instructions go to that model.
- **Quotes come from the record.** The model only points at lines. A line that isn't there is dropped. Its explanation can still be wrong, and it says how sure it is.
- **It reads a teammate's own file.** Instructions and rules you added to a teammate yourself aren't shown to Session Analyst yet.
- **A rule changes what a teammate decides.** It can't add a missing tool or change when results arrive. For those, **Copy as a brief** gives you the whole finding to hand to whoever changes Workstation.
- It keeps the newest 300 problems, 200 tasks and 60 findings. Removing the plugin leaves the rules you added in place: take them out in the teammate's own rules.
