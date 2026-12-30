# Task Monitor

Finds out where task handling goes wrong. It watches how your teammates file tasks, close them and bring up their results, keeps a page of the problem areas, and traces any one of them to the step where it went wrong.

![Task Monitor's page: problem areas and a finding](screenshot.png)

## Try it in two minutes

1. Open **Task Monitor** on the left rail and press **Check the last 30 days**. It reads your past conversations, from before the plugin was added too.
2. Open a problem area and press **Find out why** on one problem. A model reads that stretch of the conversation and the teammate's own instructions, and shows what happened, where it went wrong and why.
3. If it suggests a rule, edit it and press **Add rule**. It joins that teammate's standing rules. The page then counts how often the problem came up before and since.

When a reply isn't right, press **Look into this** under it and say what was wrong, without leaving the conversation.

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

- **It watches while it's closed.** After each turn a hook looks at the conversation and notes what it finds. No model runs for that, and no teammate gets a new tool.
- **Two things use a model, and only when you press them.** Finding out why uses the model you set for reasoning. Checking whether tasks were needed uses the one for small jobs, 25 tasks at a time. The conversation's words and the teammate's instructions go to that model.
- **Quotes come from the record.** The model only points at lines. A line that isn't there is dropped. Its explanation can still be wrong, and it says how sure it is.
- **A rule changes what a teammate decides.** It can't add a missing tool or change when results arrive. For those, **Copy as a brief** gives you the whole finding to hand to whoever changes Workstation.
- It keeps the newest 300 problems, 200 tasks and 60 findings. Removing the plugin leaves the rules you added in place: take them out in the teammate's own rules.
