# Workstation from a checkout

A private lab that copies the core layout and interaction of Grok Bot on the workforce package. It
is one half of the evidence that the same package pieces make familiar apps: an app adds only
configuration, React UI and a few small flows, and anything else it needs is a gap filed against the
package.

It draws in the Flow State design's two themes, Paper (light) and Night (near-black, warm), from
one set of tokens in `src/lib/theme.css`, mapped onto the registry's `tokens` item so the installed
components read them too. A switch in the sidebar picks the theme and keeps the pick; with none, the
page follows the system's light or dark setting. Yellow marks only the user needing to act.

- **Left:** the teammates, Lead, researcher and writer. Each row is a teammate with an
  ongoing role, never a list of sessions. A row shows the teammate's icon on its color, a line
  saying what it is doing now (*Replying to you*, *Messaging writer*, *Running coding task: …*,
  *Idle*), and how many new entries its conversation has since you last looked. The same icon
  marks the teammate in the conversation's header, on message lines and in popups; the header
  carries the same status line. A teammate that needs you says so first, with a yellow *you* chip,
  and keeps its place in the list: *Needs you · 2* counts its approvals and tasks waiting on you,
  and the conversation's cards say what each asks. The header never turns yellow and never shows
  what waits on you. For two minutes after a coding task of its
  ends, the line says *Coding task finished: …* or *Coding task failed: …*. The tab's title counts
  the teammates with something for you, *(2) Workstation*. *Notify me*, at the foot, asks the
  browser's permission and then sends a desktop notification for each new need or ended coding
  task while the tab is in the background; it is off until you turn it on.
- **Center:** the chosen worker's one conversation. It goes on for weeks, past its history window
  of 50 turns: before a turn leaves the window, it is folded into a running summary that the worker
  reads with the turns it still has word for word. A divider marks where the word-for-word turns
  begin, and reads *summarized* once earlier turns have been folded in. While a worker answers, the
  tools it uses show in the conversation as it uses them, each saying what it acted on (*Read
  …/next/plan.md*, *Search "codename" · 2 matches*). A run of them is one line,
  *Searched the code and read a file*, that opens to each. It stays folded, running or done, until
  you open it. A step whose
  result says it failed, such as a read the working folder refused, reads *(failed)* in red.
- **Typing and scrolling:** a line you send rises to near the top and its answer is written below
  it; nothing else moves the list, and *Jump to latest* appears when there is more below. A task's
  line is drawn the moment it is filed and fills in where it is. Enter sends; Cmd+Enter
  (Ctrl+Enter) sends from every box, including a teammate's instructions, where plain Enter is a
  new line.
- **Files:** paste an image, pick files with **+**, or drop them on the box; each shows above the
  text with a remove button, and your line keeps them, after a reload too. The teammate sees them.
- **Stopping:** while a teammate answers, *Stop* sits beside *Send* and stops every turn it is
  answering; Esc twice or Cmd+. (Ctrl+.) does the same from anywhere on the page, and one Esc
  never does. The button reads *Stopping…* until the turn has ended. The conversation then shows
  *Interrupted by you* after the turn's last line, read from the turn's own record, so a reload
  keeps it. While the tasks it started still run, the newest such line says how many, with *View*.
  A Stop the server refuses says why beside the button.
- **Popup:** a message line or a task line in the conversation opens that piece of work in a popup
  over it: the other worker's session, live. A task's popup also has the task's buttons (below). It closes with Esc, its close button, or
  a click outside it, and the conversation under it keeps its place. While a task runs, its feed
  ends in a live line: the command or file it is on, else its plan step, else its last progress
  note, else "Working...", with how long it has been running. Above the feed, a collapsible
  checklist shows the harness's own to-do list for the run, and keeps it after the task ends.
- **Right:** the open teammate's panel, in tabs, each with its count: *Tasks* (its open tasks,
  the ones *Running*, *Waiting on You* and *Idle* list), *Pull Requests* (its open ones) and *Routines*. *Tasks* shows once the teammate has a task and *Pull Requests* once it has a
  pull request; *Routines* always shows, so a new teammate's panel is one *Routines* tab. The tab
  you last picked for a teammate stays picked in this browser, and while it is hidden the panel
  opens on the first tab shown. *Pull Requests* counts in yellow the pull requests waiting on you; *Tasks*
  stays a plain count, and its *Waiting on You* title and each card under it carry a small yellow
  dot. *Pull Requests* lists the pull requests the runs of this teammate's tasks
  opened, so a coordinator's are those of the coding tasks it handed out: open ones first, then
  merged or closed, each with its state as its run last saw it and its task, which opens in the
  popup. A pull request links to GitHub only when its address is an `https://github.com` one;
  any other shows as plain text. *Tasks* holds the tasks its
  conversation started, coding tasks and teammates' jobs alike, in one list of collapsible
  sections, each headed by its name and count: *Running* (a run is on it right now), *Waiting on
  You* (a task holding a question, approval or review for you), *Idle* (open, with nothing
  running: queued, owing a turn, or waiting on its pull request), *Failed* and *Done*. Each lists
  its tasks as cards, newest first. A section with no tasks isn't drawn. The first three start
  open and *Failed* and *Done* start closed; what you open or close stays so for that teammate in
  this browser. A section shows its first five cards, then *Show N more* and *Show fewer*.
  *Failed* gives each task the first line of its reason. *Clear* moves the failed tasks to *Done*
  in this browser; it deletes nothing, and a task that fails again shows again. *Done* holds
  completed and cancelled tasks too, a cancelled one marked so. A task moves to its section as it
  changes, a run whose lease lapses from *Running* to *Idle*. An open card says in one line under
  its title what its run is doing now, the same for every harness: the command it runs, the file
  it edits or reads, *Thinking…*, or its phase (*Preparing worktree…*, *Checking the work…*),
  else what it waits on (*Waiting on PR #5661*; under *Waiting on You*, just
  the question), and *Starting…* until its run says. Each card opens the task in a popup, and a
  task's line in the conversation uses the same word and colour as its card. *Routines* lists the
  routines that act through the teammate.
- **How conversations look** is yours to choose under Settings → Conversations: a task or a message
  between teammates is a line, a small card or a full-width card, or each kind of entry has its own
  size. A line opens in place to its details, and in its popup from its words or the open icon. The
  choice is kept in this browser.
- **What it is doing** while it answers shows in how the three blue dots move, and in the words
  beside them: bringing in a teammate, searching, reading, writing a file, running a command, any
  other tool, trying again after a failed step, or thinking. Each move starts and ends as the same row.
- **Keys:** ⌘K (Ctrl+K) finds a teammate by its name or role, or opens *Hire a teammate*. Alt+↑
  and Alt+↓ move to the previous or next teammate. `/` puts the cursor in the composer, and `?`
  lists every key. Opening a teammate puts the cursor in its composer. Firing a teammate you hired
  asks first in a row under the header, with *Keep* focused.
- **The page's address** names the open teammate and an open task popup
  (`?worker=<id>&session=<id>&task=<id>`), so a reload or a link reopens them, and Back returns
  to what you had open before. A link to a teammate or task that is gone opens the first teammate.
- **A task's time:** each task in the panel carries it. A running one reads *working · 4m 12s*,
  counted from when this attempt's run started, so a retried task starts again from zero. A
  running task whose run has stopped answering reads *quiet for 40m* in amber: the run stopped
  renewing its claim on the task (the board's lease lapsed), as when the server running it died,
  and it stays quiet until the board hands the task to a new run. A run that is alive but slow
  keeps renewing, so it never reads quiet; a long clock is the sign there. Nothing reads quiet
  while the panel has lost the server. An ended task says how long ago it ended, and the panel's
  heading counts the tasks running, waiting, failed and done.

Scope is core messaging and session management. There are no group chats, no new-chat button and
no session list. The design and the decisions behind it are in the
[spec](../../specs/issues/FIX-2154/SPEC.md).

## How the team works

### Messages and tasks

Workers message each other where you can see it. When Lead messages researcher, a line,
*Messaged researcher*, shows in Lead's conversation and the message lands in researcher's.
The line opens researcher's turn on it in a popup: what it read, what it did, and the reply it sent.
The reply lands in Lead's conversation. A message and its answer are one line, whichever of the two
wrote first: it says *replied* or *answered* and opens to both, in order. When the answer comes
after something else (an answer to you, a line of yours, a new day), a quiet line, *researcher replied*,
also marks when it came. A message never interrupts the turn you are in: while Lead is answering
you, researcher's reply shows as a pending line, and Lead reads it right after.

Each worker does real work. researcher reads the working folder's files and searches the web, writer
drafts from the working folder's files and from pages it fetches, and Lead hands out the
work. Lead sends a quick ask as a message, and real work as a task: a job that needs the
folder's files read goes to researcher or writer, and a job in several parts goes out as several
tasks, in order. When a task ends, its own line in Lead's conversation says so and opens to the
result, so nothing repeats it. Only when something came in between (an answer, a line of yours, other
steps, a new day) does a quiet line, *researcher finished: Look up the launch date*, also mark when it
ended. Either opens the task in a popup. A task that finished without writing a result says so, in
place of the result. Lead's own answer on it shows in full below.

### Coding tasks

A code change is a coding task, not a teammate's job. Coding runs in the background, the way a
coding agent's job does: you watch it, you don't talk to it. Ask Lead for a code change
and Lead starts a coding task in the working folder, on one of three coders, one per coding agent:
Claude Code, Codex and Cursor. Name one ("have Codex do it") and it goes there. Name none and it goes
to Lead's **Preferred coder**, set in *Edit teammate*; with none set, to the only one ready, and with
several ready Lead asks which. A coder that can't run here is never swapped: Lead says what to run.
**Can hand coding to**, in the same form, ticks the coders a teammate may use, and the server refuses
the others. **Can hand tasks to** does the same for the other teammates. Ask for a model or an effort in words and Lead sets it on the task. Cursor runs with its
sandbox off: a run on an untrusted repository can read your files and act as you. The coders are off
the list and never messaged; each one's `WORKER.md` names its agent (`harness:`), and the rest of that
file is its instructions: every run is told them before the task. A line in Lead's conversation and a
row in Lead's panel show the task, tagged with the agent it runs on (and the model, once the
run reports one), and open its run in a popup. Once the run reports what it spent, the line adds its
tokens and, when the vendor reported a charge, the cost; the popup splits input from output tokens, and
the panel totals Lead's coding tasks. A run billed by subscription shows tokens and no cost.
Its ending shows in Lead's conversation as any task's does. To change a coding task, tell Lead, who starts the next one,
or use the task's buttons.

A task's popup acts on the task with no turn of Lead's in between. **Stop** ends it, after asking
once. Once it failed or was stopped, **Try again** runs it again as the same task, and a coding
task has one **Try again with …** per other coder Lead can use, which files a new task
for that coder, its brief the old one plus a line naming the task it re-runs; the old task stays as it was,
and the result lands in Lead's conversation like any other. When the board refuses a
press (the same work is already open, say), its words show in place. A failed task's reason
shows as an error at the top of its popup.

A coding task's popup says *Starting on Codex…* from the moment the task is filed. Once the run
starts, its steps show as they happen, and once it finishes, the result is above them. The
steps are plain: what the agent wrote, as text, and what it did, such as *Read
…/src/session-feed.ts*, *Edit README.md* or the command it ran. A run of steps folds into one line,
*Ran 3 commands and edited a file*, that opens to each one. The steps read the same on all three
agents, though each names its tools its own way. A Claude Code run loads the working folder's own
Claude Code settings and `CLAUDE.md`, not your user-level ones, so an output style set in yours
doesn't show in its steps.

**Where a task works and where its work goes** is said when it is filed. By default a task works in a
worktree of its own, on a branch of its own, and a new pull request is opened when it finishes, with
nothing to press. Ask Lead for another: an open pull request ("put it on #412"), a local branch that
stays on this machine, or your current branch. A task in your current branch works in the working
folder itself, on the branch you have checked out, and its commits land there. One such task runs at a
time, and none starts over uncommitted changes. You can edit files while it works; it commits only its
own. Switch branches and it stops, and says so. The task's card names the place. The folder's defaults
are in Settings → Coding (*Where a coding task works*, and *When a task finishes*, which shows only while
tasks work in a worktree). A task you ask for in its own worktree still follows the hidden one.

**A task's popup is one sheet, for every task.** From the top: what was asked, where it works and
where its work goes, then what its last finished run came back with (its words, the checks,
screenshots, the files it changed), then its steps, folded once nothing runs. At the foot there is one
box and one button, and the button says what a press does now:

- *Send*, while it works: your words reach the run.
- *Answer*, when it asks you something.
- *Accept*, when it finished on a branch. It ends the task and leaves the branch as it is. Nothing is
  merged for you. When its work is on a pull request that takes no push from here, the task then waits
  for that to merge.
- *Push to PR #n*, when someone else's pull request is open from its branch and can take its commits.
- *View PR #n*, while its pull request is open. The task completes when that merges.
- *Try again*, when it failed, was stopped, or couldn't reach its pull request. A refused push
  shows its reason under where the work goes. Beside *Push to PR #n* and a refused push's *Try again*
  is *Keep it on its branch*, which ends the task and pushes nothing.
- *Let it start*, when a teammate filed it for a wider place than the folder's own.

Type in the box on a finished task and the button becomes *Ask for changes*, which gives the same
coding session one more run holding your words. *Stop* is in the header until the task ends.

A task that committed and whose pull request couldn't be opened, or that stays on a local branch or
your current branch, waits for you before it completes. So does one with someone else's pull request
open from its branch. A run that opened its own pull request and
pushed every commit to it doesn't: you review it there. A commit it left unpushed still asks.

The page's context strip shows which coding agents this machine can run, each with what to run
for one that isn't ready ("Codex has no credential: Not logged in. Run `codex login`, or set
CODEX_API_KEY.").

Lead sees the same rows, so it starts coding tasks only on an agent marked ✓ and tells
you what to run for one that isn't. The harness kit's `harnesses` flow's `readiness` view returns the rows,
and `{ refresh: true }` checks again. A task on an agent last read as not ready is checked once
more before it starts, so signing in after the lab started works without a restart. If it still
isn't ready, the task fails at once with a line that names the agent and what to run, such as
"Codex isn't set up on this machine: Codex has no credential: Not logged in. Run `codex login`, or
set CODEX_API_KEY. Then start the task again." It never runs on another agent instead.

The page shows the same rows as chips over the conversation, with a Re-check button, next to the
working folder, the model and the default agent the lab was started with. If the folder's own
`.gitignore` un-ignores `.flow-state/data/harness-manager/`, or it tracks a run's file there, that
line says so too, since a coding task's checkout of it would be refused. An empty conversation offers a few lines to start with, built from who that
worker hands work to; a click puts one in the box and sends nothing.

There is one working folder, the repository that holds the folder Workstation opens (see [Run it](#run-it)),
and every job that needs files works in it. Nothing on the page picks a folder, and no worker can
name another one.

### Your own teammates

You can hire teammates of your own (*Hire a teammate*, under the list): a name, one line on what it
does, its instructions, and optionally its model. It joins the list at once, you can talk to it, and Lead can
hand it tasks. *Edit teammate* in a conversation's header opens a dialog to rename a teammate, rewrite
its instructions, or change its model (what its replies run on, from the next reply). A teammate has no coding
harness of its own: coding work starts on the lab's default. A teammate from the files can be edited too,
but its core instructions can't be replaced: the dialog shows them read-only, and you add *Additional
instructions*, which it reads after the core ones. *Reset to default* puts its file back. Your own teammates' header has *Fire*, which takes them off the list; their conversation stays readable.

### Routines

Lead, researcher and writer can each follow a GitHub pull request for you, or run something on a
clock. Ask in words: *"Follow acme/api#412 and tell me about every review on it."* The teammate
saves a routine, and each new review on that pull request reaches the same conversation as a
message, once. *"What are you following?"* lists your routines; *"Pause that"* and *"Stop
following it"* pause or delete one. A clock routine (*"Every Monday at 9, check the open pull
requests"*) files a task at its time.

The lab polls GitHub; it needs no public address. It reads GitHub with the token of whoever runs
the lab: `GITHUB_TOKEN`, or what `gh auth token` answers at start. The lab has one user
(`WORKSTATION_USER`): it takes every request as that user, whatever user the request names, so
the token serves nobody else. The lab keeps its data in its own organization (`teammates-lab`, the name it was first stored under), so conversations saved before the lab named one don't open. With no token, a GitHub routine is refused, naming
`GITHUB_TOKEN`, and clock routines still run. Clock routines and polls tick from two SQLite files
beside the store.

## Run it

This repository is a Workstation folder: its root holds a committed `.flow-state/`, with the team's
`name`, the `setup` a coding run's checkout runs first (`pnpm install`) and the `checks` it must
pass. Run it from the repository root:

```bash
pnpm flow-state start        # opens this repository; the banner says "this folder has .flow-state/settings.json"
pnpm flow-state init         # once: trusts the folder, so the committed setup and checks run
```

`pnpm flow-state` runs the `flow-state` command: bare, it opens the app as `start` does; with a
command, it runs that one. Before either it refuses a Node older than 24, naming the version, and
warns on a newer one.

`start` needs no `init` first: untrusted, the folder's `setup`, `checks`, `harness` and `user`
are left unread, and the rest works. `init` changes no file here: the committed files are the
ones it writes. Inside a package folder, `pnpm flow-state` is not a script; run it from the root.
`start` needs the pages built (`pnpm --filter @flow-state-dev/workstation build`, or `vite build`
in the package) and says so when they aren't.

Trust is one record per folder. Trusting the root for Workstation also trusts it for fsdev's keys:
`pnpm fsdev` then reads the root's `.env.local` and `.flow-state/.env` too.

To work on the pages, run the lab with the DevTool beside them:

```bash
pnpm dev    # from the root: the package's dev script below
pnpm --filter @flow-state-dev/workstation dev
```

It builds the pages and serves them with the lab's server (`fsdev.config.mts`), run from the
repository root, so it opens the same folder, settings and store as `start` (the app kit's
`openAppFolder`). Settings are `.flow-state/settings.json` → `workstation` (the user file
`~/.flow-state/settings.json`, then the folder's over it), and the store and coding runs go in
`.flow-state/data/workstation/`, which git ignores. A store an earlier `dev` made under
`packages/workstation/.flow-state/` is no longer read; delete it. A leftover `.fsdev/` at the root is
refused by name; delete it too.

Keep your own coding agent, model and user in `~/.flow-state/settings.json`: the folder's value
wins over yours, so the repository commits none of them. In a trusted checkout, a setting saved on
the *Settings* screen rewrites the committed `.flow-state/settings.json`: commit it in a pull
request or revert it. A coding run starts from the commit, never the changed file, and can't
change `.flow-state/` itself. Untrusted, *Settings* can't write the folder's file. Keys are per
install: they come from the trusted folder's `.flow-state/.env`, which the Settings screen writes;
`~/.flow-state/.env` is not read for keys. These variables, read
only from where the server was started (never from a key file), are read over the settings:

| Variable | What it sets | Default |
|---|---|---|
| `WORKSTATION_MODEL` | the model Lead, researcher and writer answer on | `openai/gpt-6-luna` |
| `WORKSTATION_MODELS` | the models offered wherever a model is picked, comma-separated, in place of the ones Workstation ships (the `models` setting) | the shipped list |
| `WORKSTATION_CODING` | whether the team codes, `true` or `false`: off, the start banner says so and why | `true`, when git runs and a repository holds the folder |
| `WORKSTATION_ADDRESS` | the app's own web address, such as `https://team.example.com`, where a browser signing in to a connector's service comes back to (the `address` setting) | none: a sign-in comes back only to this machine |
| `WORKSTATION_USER` | who the page acts as | `you` |
| `WORKSTATION_RUN_TIMEOUT_MS` | the wall-clock budget for one coding run, in milliseconds | none: the harness-manager's 4-hour cap applies, and a run that goes quiet for 20 minutes stops; set this to cap runs tighter |
| `WORKSTATION_SETUP` | a command each fresh worktree runs before its coding run starts, such as `pnpm install --frozen-lockfile`; no shell | none |
| `GITHUB_TOKEN` | the token a routine that follows a GitHub pull request reads GitHub with, for the lab's own user alone | what `gh auth token` answers at start; none, and GitHub routines are refused |
| `GITHUB_REVIEWERS` | the GitHub accounts, comma-separated, a coding run hears on the pull request it opens: their reviews and comments reach the run's session, which answers them in the pull request. List a bot by its login, such as `greptile-apps[bot]`; a person is heard only while they can also push to the repository. It is the default of the trusted-reviewers list until that list is first saved: after that the saved list wins, an empty one included, and Lead changes it on your own word, with your Approve in Inbox. The repository is public and a run acts on what it hears, so no one else is heard. A failed check on that pull request reaches the run whoever ran it, as its name, outcome, commit and link only; a passing one doesn't. So do merge conflicts with its base branch, once for each commit, and the run resolves them and pushes. `WORKSTATION_GITHUB_REVIEWERS` is not read, and stops the start naming this one | none: nobody is heard until the list is saved |
| `WORKSTATION_CHECKS` | the commands a coding run's worktree must pass before its task is done, `;`-separated, such as `pnpm typecheck; pnpm test`; no shell, so a `;` inside one command, even quoted, isn't supported. A red one sends the run back with the command's output | none |
| `WORKSTATION_PASS` | the server's keys every coding run is handed by name, comma-separated, such as `LINEAR_API_KEY` for a repository skill that calls Linear; every coder (Claude Code, Codex, Cursor) gets them, and a key not named reaches none. The same list as `workstation.pass` in a trusted folder's settings, which this wins over. A name that is not a variable name stops the lab at start, and so does a key for direct model calls (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` and the others in Settings under *Direct API*): a coder runs on its own sign-in or its own key | none: each coder gets only its own keys |
| `WORKSTATION_CODEX_SANDBOX` | `true` sandboxes Codex runs: they read everything but write only their checkout, its git directories and temp folders, with the network open. The same as `workstation.codexSandbox` in the folder's settings (*Sandbox Codex* under Settings → Coding), which this wins over; there, on applies unconfirmed and off once `flow-state init` confirms it; restart to apply it | off: Codex reaches what your account can, as Claude Code does |
| `WORKSTATION_GITHUB_READS` | `true` gives Claude Code's read-only turns (which have no shell) one tool that reads GitHub's REST API: GET only, and only a repository's pull requests, issues, check runs and Actions runs with their reviews, comments, files and jobs (no secrets, variables or contents). It reads as the agents' GitHub account when `WORKSTATION_AGENT_GITHUB_TOKEN` is set, else on the operator's token (`GITHUB_TOKEN`, else `gh auth token`). The token stays in the server: the run never sees it, and the tool can change nothing on GitHub, but it reads any repository that account or token can. Codex and Cursor read-only runs have no such tool, and Workstation fills no Claude Code plan value. The same as `workstation.githubReads` (*Let read-only runs read GitHub* under Settings → Coding), which this wins over; a folder's own value applies only once confirmed with `flow-state init`; restart to apply it | off: a read-only run can't reach GitHub |
| `WORKSTATION_CODING_WORK_IN` | where a coding task works when it doesn't say: `worktree`, or `current-branch`, the working folder itself. The same as `workstation.codingWorkIn` in the folder's settings, which this wins over | `worktree` |
| `WORKSTATION_CODING_LAND_ON` | where a worktree task's commits go when it doesn't say: `pull-request`, or `local-branch`. The same as `workstation.codingLandOn`, which this wins over | `pull-request` |
| `WORKSTATION_DEVTOOL` | `true` gives the DevTool a tab on the left. The same as `workstation.devtool` in the folder's settings (*Show the DevTool* under Settings → Developer), which this wins over; restart to apply it. Its Resources and Suspensions views read everything the server holds, so they open only on loopback with no sign-in and no `WORKSTATION_TRUST_PROXY`. The super app sets it to `false` behind its sign-in | off |
| `WORKSTATION_SCREENSHOTS`, `WORKSTATION_SCREENSHOT_PATHS` | the command that photographs the working folder's screens, and the `,`-separated paths (globs from the folder's root) whose change runs it. Once a coding run's checks pass and it changed a matching file, the command runs in the run's worktree and in a clean copy of its base, writing one PNG per screen into the folder `FSD_SCREENSHOTS_DIR` names; the review card shows the first changed screen before and after, and Open review shows them all. A failed capture never fails the run. For this repository: `pnpm --filter @flow-state-dev/workstation screenshots` and `packages/workstation/src/**` | none: no screenshots |
| `WORKSTATION_AGENT_GITHUB_TOKEN`, `WORKSTATION_AGENT_GIT_NAME`, `WORKSTATION_AGENT_GIT_EMAIL` | the coding agents' own GitHub account: a token of it, and the name and email their commits carry. Set all three or none; some of them stops the lab at start. See "The agents' own GitHub account" | none: the agents commit, push and comment as you |

The model for one type of work (`intent/utility`, `intent/plan`, `intent/synthesize`, `intent/code`, `intent/reason`)
has a setting and no variable: *Models by type of work* in Settings, or `workstation.utilityModel`, `planModel`,
`synthesizeModel`, `codeModel` and `reasonModel` in `settings.json`. `intent/chat` is `workstation.model`.

Only the *Enabled models* in Settings run, and every model field offers them. Core ships that list
(`MODEL_LIST`) with every model on. To write the list yourself, set `workstation.models`: it takes the shipped
list's place, and a release no longer changes it. Settings never rewrites that list. On top of either, it saves
only what you changed: `workstation.modelsOff`, which wins, `workstation.modelsAdded` for a model the list doesn't
have, and `workstation.routeFirst` for the account a model asks first. A call for any other model is refused by
name, but a type of work set to one runs on the team's model. The team's own model is always on. Each choice
says where its calls go (a maker's key, Vercel AI Gateway or OpenRouter) or why it can't run.

### The agents' own GitHub account

Without one, a coding run commits, pushes and comments with your git and `gh` sign-in, so on
GitHub its pull request and its replies are yours. The pull-request follow drops the
subscriber's own comments, and the subscriber is you, so your own review comments never reach
the run. With the three `WORKSTATION_AGENT_*` settings, every run commits as that account, pushes
and runs `gh` with its token (an ssh remote is reached over https, so your key isn't used), the
lab opens each run's pull request and posts its review replies with it, and the follow's own
account is the agents'. Their comments and replies are dropped as their own; yours are heard,
once you are on the trusted-reviewers list.

1. Create a GitHub account for the agents and give it write access to the repository (a
   collaborator with *Write*, or a member of a team that has it).
2. Signed in as that account, create a fine-grained token (*Settings → Developer settings →
   Fine-grained tokens*) with the repository's owner as resource owner and only that repository,
   with *Contents: Read and write*, *Pull requests: Read and write*, *Issues: Read and write*
   (pull request conversation comments) and *Metadata: Read*. An organization that requires
   approval for fine-grained tokens has to approve it first.
3. Where you start the lab (your shell, never a key file), set `WORKSTATION_AGENT_GITHUB_TOKEN` to the token,
   `WORKSTATION_AGENT_GIT_NAME` to the account's name, and `WORKSTATION_AGENT_GIT_EMAIL` to its
   email or its `<id>+<login>@users.noreply.github.com` address, so commits link to it.
4. Add your own login to the trusted reviewers: in `GITHUB_REVIEWERS` while the list was never
   saved, otherwise ask Lead to add you and approve it in Inbox.
5. Restart the lab. A pull request followed before the restart keeps the account it was
   followed as; one opened after it is followed as the agents'.

The model needs a credential the gateway takes (`AI_GATEWAY_API_KEY`). Each coding agent needs its
own sign-in or key: Claude Code signed in, or `CLAUDE_CODE_API_KEY`; Codex signed in (`codex login`), or
`CODEX_API_KEY`; Cursor signed in, or `CURSOR_API_KEY`. Cursor runs on `composer-2.5`. researcher's web
search needs one search provider's key (`TAVILY_API_KEY`, `EXA_API_KEY`, `BRAVE_SEARCH_API_KEY`, or another
`@flow-state-dev/tools` takes) in the shell, in Settings under Accounts (*Web search*), or in the folder's `.flow-state/.env`, not a
`.env.local`, which only `fsdev` reads; fetching a page needs none. `doctor`'s *Web search* row says whether one is set.

The team works in the git repository holding the folder the server opened. A folder no repository
holds, or a machine with no git, starts the lab with coding off: the start banner, `init` and
`doctor`'s *Coding* row say why and what to do. It never falls back to another folder.
Each coding run works in a worktree of the repository, under `.flow-state/data/workstation/runs/`. A run keeps its own notes under
`.flow-state/data/harness-manager/` in its checkout; the host writes the line that keeps them out of
git into the repository's `info/exclude`, so the checkout needs no `.gitignore` line, and a branch
that changes `.flow-state/` is refused when the run settles. The checkout's own branch and working tree are never changed.

Each time a coding task ends, the lab looks at that user's worktrees and removes the finished ones.
A worktree is finished when every task and follow-up in it ended at least a day ago, its branch
merged or has no commit of its own, nothing in it is uncommitted, and no run or message is working in
it. Files git ignores there go with it only when something makes them again: `node_modules`, `dist`,
`.next` and the like, and the run's own files under `.flow-state/data/harness-manager/`. One holding
any other ignored file, a design mockup in an ignored `ideas/` folder say, stays, and so does one whose
ignored files can't be read. Everything else stays too: unmerged work,
a fast-forward merge (it leaves nothing to tell it by) and a worktree whose conversation was deleted.
The branch and the coding agent's conversation are kept, so a retry, a follow-up or a message makes
the worktree again in the same place. `fsdev worktrees` lists and removes the rest by hand.

### The host

`host.mts` puts the lab's server together from package pieces. `flow-state start` and
`fsdev.config.mts` open the folder through the app kit, and both build the server with
`workstationApp` (`server/app.ts`), which calls `openWorkstation` with the `workstation` kit's settings
(`server/kit.ts`) and the variables above. What each piece is for:

- **Lead, researcher and writer** run on the workforce kit's built-in `agent` flow, so each has
  `tell` and one conversation where messages land. Memory is listed once in `uses`:
  it reads, and its capture records each turn on the flow's `answerCompleted` point. What was said before the history window is kept by
  the built-in flow, which folds older turns into a summary by default, so the lab wires none of
  its own. The flow's tool catalog holds web search and fetch, and the working folder's source
  reads; each worker's `tools:` line picks its own from them. Each teammate's `icon:`, `color:`
  and `suggestions:` lines ride on its roster row (`settings` and `showSettings`), so the page draws them.
- **Claude Code**, **Codex** and **Cursor** are the coding workers, on the harness kit's coding worker
  flow (`coder`): each takes the tasks a teammate files for it and runs them on the harness its file names, in a worktree of the working folder. Before a task starts, the harness's
  readiness is checked; one this machine isn't set up for fails the task with a sentence that names
  it and says what to run. A run that committed waits for your review, and the working folder's
  checks pass first. A shutdown waits for a coding run still going, its checks included.
- **Readiness** is the harness kit's: put in the workers' context so Lead files coding work only on
  a ready harness, and served as the `harnesses` flow's `readiness` view, read with no session,
  which `{ refresh: true }` reads again.
- **The working folder** is one git checkout the operator names. It is the host's constant run
  source, so every coding run and every read of the workers' source tools works in it. There are no
  projects: no worker has a project tool, and nothing a model writes can name another folder. So
  the operator also names its checks, the commands a coding run's worktree must pass before its
  task is done, and a setup command each fresh worktree runs first so the checks find what they
  need. Neither runs through a shell.
- **The lab's context** is the `lab-context` flow's `context` view (`flows/lab-context.mts`, its ref beside it in `lab-context-ref.mts`), read
  with no session: the working folder, the model, the default harness, which workers each worker
  hands work to (read off the workers' files), and, when the folder would commit a run's files, the
  problem a coding run's checkout would be refused with (checked at start, never fatal). The page
  draws its context strip and first-run lines from it.
- **Workstation** you hire from the page are rows of your own roster, written through the workforce
  kit's roster flow; nothing restarts.
- **Hiring from the conversation:** Lead holds workforce's `hire` and `fire` tools (the `hireWorkers`
  mixin), so you can ask it for a teammate or to let one go. They are the roster's own hire and
  fire, the same as the page's. A hire you ask for lands at once; a fire waits for your Approve in
  Inbox. Only your own message can start either. A hire's
  model must be one of the enabled models with a key or gateway set, on the page's form too; a taken
  id, an unlisted model or one with no key is refused before anything is written. It never takes an
  API key.
- **Routines:** Lead, researcher and writer hold the routine tools, so you can ask one to follow a
  GitHub pull request or to do something on a clock, and to list, pause or delete what it follows.
  A pull request's events are polled (no public URL) on the operator's own GitHub token, for the
  operator alone (`@flow-state-dev/github`'s `operatorGitHub`); `fsdev dev` ticks the polls and the clock routines,
  each from a SQLite file of its own beside the store.
- **Trusted reviewers** are the GitHub package's one stored list (`githubTrustedReviewers`), `GITHUB_REVIEWERS`
  its default until it is first saved. A coding run follows its pull request through the list's
  follow, which hears a listed bot or a listed person who can push, and nobody else; the GitHub
  service trusts no bot of its own. The list's only writer is its `setGitHubReviewers` tool, which
  Lead alone picks, through the `githubReviewers` mixin rather than a `tools:` line, so it
  keeps every tool it had. No HTTP action writes the list.
- Every request is the lab's own user in the lab's own org, never a user the request names: the
  operator-only GitHub token is gated on it. `openWorkstation`'s `user` option, which names the user
  each request is (the lab's own when it names none), is for a goal's host that needs two users
  in that org; `fsdev.config.mts` never sets it. A consult of another conversation reads on a smaller
  model (`intent/utility`).

Durable, on SQLite: a worker message a busy host turned away is sent again on its session's wake,
and a restart keeps every conversation.

### Try it

With a working folder whose README says the launch date, ask Lead *"Ask researcher for our
launch date, and help me outline the post."* Lead answers and messages researcher, which
reads the date from the README. Before researcher replies, send Lead a second line: the
reply shows as pending, then lands after Lead's answer, and Lead uses it in its
next line.

Keep talking past 50 turns and the divider reads *summarized*: a fact you gave Lead a
hundred lines ago is above it, and Lead still knows it.

Then ask Lead *"Fix the typo in the README's first line."* Lead starts a coding
task, the run shows its steps, and the result lands in Lead's conversation.

The goal check drives all of this in a browser:
[`goals/workstation-lab/a-worker-talks-to-another-while-you-talk`](../../goals/workstation-lab/a-worker-talks-to-another-while-you-talk/goal.md).

The screen tests run on a scripted server, `test/scripted-server.ts`: a stand-in at the client
that stores items and answers the package views, so every line the screen draws goes through
`src/app/`'s hooks and the real client. The contract tests in `test/contract/` run their
scenarios (a task's result, a line sent mid-turn, a failed turn and its Retry, a held question
and its answer, a cancelled task, a stopped turn, a line with files, a lapsed connection) through
those hooks against the scripted server and against the lab's own server (`host.mts`), in
process, with only the model scripted and coding runs on the scripted harness. A scenario the lab
can't show yet is marked to fail with the issue that adds it.

## What the screen reads

Every read is a package hook and every write a package client's call, over the one client
`AppProvider` holds (`useAppClient()`). The roster, the lab's context, harness readiness, busy status
and worker messages are package views a screen reads with `react`'s `useView`, and the roster's
changes go through workforce's client. A conversation is read once for every screen on it, by its
follower (`ConversationFollower`, in `src/app/conversations.ts`): its items on `react`'s
`useSessionFeed`, its turns on workforce's session turns view, and the history summary through
`useResource` by session id. Its writes go through workforce's client (`useConversationCalls`).

| On screen | Package piece |
|---|---|
| The worker list, sending, the conversation | the workforce client's `watchRoster()` (its roster view), `ensureWorkerSession` and `send` (the flow's `respond`), the session's items on `useSessionFeed`, and workforce's session turns view for whether it is answering |
| Busy status: the dot and the *Idle* age | workforce's worker sessions view (the default conversation, and whether a turn runs in it) and session turns view (when the last turn ended, else started) |
| The context strip and the harness chips | the lab's `lab-context` view (`flows/lab-context.mts`) and the harness kit's readiness view; *Re-check* reads readiness again with `{ refresh: true }` |
| A failed turn and *Retry* | the engine's `error` item for the turn, drawn by the UI registry's `request-recovery`, imported from `@flow-state-dev/ui`; Retry is the workforce client's `retryTurn`, on the newest turn only, and only for a turn the session turns view names as one the engine retries |
| Workers telling each other news | `tell`, the received-message item (`workforce:received`), and workforce's worker messages view: a worker's open messages, and the row and answer of each line on screen, found through the message log's indexes |
| Hiring, changing and firing your own teammates | the workforce client's `hire`, `edit`, `reset` and `fire`, on the roster flow |
| Task lines | the conversation board's rows |
| Stop, and the stopped line | the workforce client's `stopTurns`: each turn running when it reads them, and each line you sent before the press; a line you send after it runs on. The line is the UI registry's `request-recovery` stopped look, imported from `@flow-state-dev/ui`, after each turn the session turns view lists as `aborted`, with the session stream's unfinished runs as its count |
| A teammate's icon and color | its `WORKER.md`'s `icon:` and `color:` lines, declared on the `agent` flow with `settings` and shown on its `roster()` row with `showSettings` |
| The lines an empty conversation suggests | its `WORKER.md`'s `suggestions:` list, up to three, on the same route as `icon:`; a worker whose file sets none offers lines from who it hands work to |
| The status line | the worker sessions view and the conversation's items for what it is answering, the board's rows for a running coding task, the worker messages view for a message waiting on a reply |
| A message's popup | the session the message's row says it was delivered to, followed with `react`'s `useSessionFeed`: the turn whose received-message item carries the message's id |
| The working folder | `localWorkspaceHost` with a constant run source, `{ kind: "repo", repo }`, and the folder in `localRepositories`; `projectSourceTools` read it |
| Coding tasks and their runs | the conversation board's rows assigned to the worker on the coding flow, which the list leaves out; the row's `run` link, read as the run session's items |
| A task waiting on you, and your answer | the row's holds through the Inbox's `inboxItems` and `taskView`, answered with the Inbox client's `answerOne`; a review drawn by the UI registry's `review-hold`, imported from `@flow-state-dev/ui`, from the run's stop read by harness-manager's `reviewDetail` |
| A task's buttons | the Inbox client's `board(at)` on the conversation that filed it (`cancel`, `steer`, `release`, `retry`, and `refile` for a re-run), drawn by the UI registry's `task-actions`, with a failed task's error drawn by its `error` (`ErrorBody`), both imported from `@flow-state-dev/ui` |
| A run's steps in plain words, in a popup and inline in the conversation | the UI registry's `tool-naming` and `tool-grouping`, imported from `@flow-state-dev/ui`, over each tool call's name, arguments, status and result: `toolSubject`, `toolStepState` (with `toolOutcome`), `toolRunState` and `withToolState` |
| Approving what a worker asks | `react`'s `useApproval` on the `user_approval` stop, through the conversation's flow |
| The divider and its *summarized* label | the latest turn's `historyStart` on workforce's session turns view, and the history summary resource (workforce's `historySummaryResource`), read with `useResource` by session id |

The conversation follows its session's stream. Its turns view and the history summary read again
when the server says they changed, and on a host whose push can miss a change, such as the SQLite
store the lab runs on, every 1.5 seconds as well. A long reply costs them no more reads than a
short one.

`icon:` names one of eleven bot faces, `pip`, `tally`, `bolt`, `dot`, `hex`, `sprocket`, `visor`,
`dome`, `pod`, `telly` or `chip`, and
`color:` one of the team palette, `coral`, `amber`, `mint`, `teal`, `iris`, `orchid`, `rose` or
`slate`, each three `--team-*` tokens in the theme (an older `blue`, `green` or `violet` reads as
`iris`, `mint` or `orchid`). A teammate whose file sets neither line, such as one you hire here, gets
a face and a color picked from its id. The bot shows what the teammate is doing: running, needs you,
queued, done or idle.

Not wired yet:

- **Editing a worker from the files.** They are read-only on the roster; how a user changes one (a
  fork that stands in for it, or another way) waits on a product call.
- **Saving writer's drafts.** No package tool writes files from a worker's turn yet, so writer
  answers with the draft rather than saving it.
- **The source tools' own descriptions say "project".** `projectSourceTools` describe what they read
  as "the project this session works in". Here that is the working folder; the lab doesn't rename
  package tools.
