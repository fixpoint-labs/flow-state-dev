/**
 * The lab's settings for the shared inventory (`labs/test-support/inventory.mts`):
 * every rule, the files that go, what is left of its read model, and the
 * types its screen computes itself. `inventory.test.ts` runs them against
 * `inventory-allowlist.json`, which only shrinks.
 */
import type { AppInventory } from "../../../labs/test-support/inventory.mts";

export const workstation: AppInventory = {
  path: "packages/workstation",
  formerPaths: ["packages/teammates", "labs/teammates"], // retired-name-refusal: where it was before
  entry: "src/main.tsx",
  rules: ["L1", "L2", "L3", "L4", "H", "own sessions"],
  gone: ["src/adapter.ts", "test/fake-app.ts"],
  typesSkip: ["src/components/"],
  /**
   * The configuration's cap: its code alone (`host.mts` and
   * `fsdev.config.mts`), with headroom over their current count.
   * Workstation is becoming a full app, and its team's and workers'
   * instructions (`TEAM.md`, `WORKER.md` under `workforce/`) are its own
   * content, not glue: capping them pushes nothing into packages, so they
   * count as content. The code stays capped, so reusable behaviour still
   * can't settle in the app. Raised from 255 to 275 for the `coder` kit
   * and its `workerSettings` slot: a kit is declared in `kit.mts`;
   * and to 290 for the `work` kit, a page and a list.
   */
  configLines: 290,
  instructions: "content",
  /**
   * The `flow-state` command's install shell: the command and its bin
   * (`cli/bin.ts`, `bin/`), reading and writing an app folder, `init`,
   * `doctor`, the server process and its supervisor (`server/`), the build
   * and install scripts (`scripts/`), the DevTool's page (`devtool.html`,
   * as `index.html` is the app's), the server install's Docker image and
   * install script (`deploy/`), and the settings schema they write.
   * It runs before the server exists and holds no flow behaviour; the
   * server it builds is still `host.mts`, under the configuration's cap.
   *
   * And `plugin-ui/`, the library the page supplies to plugins' screens. It is
   * no screen of the lab's: it reads and runs whatever flow a plugin names, so
   * L3, which keeps this app's own screen on its packages' hooks, isn't about it.
   */
  outside: [/^plugin-ui\//, /^cli\/bin\.ts$/, /^bin\//, /^server\//, /^scripts\//, /^deploy\//, /^devtool\.html$/, /^workstation\.schema\.json$/, /^tsconfig\.build\.json$/],
  /** `src/app/` is the read model the screen still reaches the server through: no file there may grow, and a new one fails. */
  readModel: ["src/app/"],
  /**
   * The types the screen computes itself, by the module that exports them:
   * where you are (`Address`), a teammate's look and its bot's state, the
   * page's theme, what the screen works out
   * from several reads (its status line, what it needs from you, what it
   * alerts on, a task's word), and a conversation drawn from its stored
   * items. A type that left the allowlist for this list names its reason
   * ({ name, reason }).
   */
  screenTypes: {
    "src/lib/address.ts": ["Address"],
    "src/lib/coders.ts": [
      { name: "CoderChip", reason: "What `coderChips` joins from three reads: a coder on the conversation's delegate list, its coding agent's readiness, and whether the teammate prefers it." },
    ],
    "src/lib/conversation.ts": [
      {
        name: "ConversationView",
        reason: "What the conversation's follower assembles from three reads: the session feed's items (as React's `conversationLines` reads them, with the turns), the session turns view's turns and the screen's own Stop.",
      },
      {
        name: "WindowMark",
        reason: "The divider: which line the worker's word-for-word window starts at, computed by `windowMarkOf` from the items, a turn's `historyStart` and the summary's mark.",
      },
    ],
    "src/lib/conversation-look.ts": [{ name: "ConversationLook", reason: "How this viewer has conversations drawn, kept in this browser as the theme is; no server read." }],
    "src/lib/sidebar-look.ts": [{ name: "SidebarLook", reason: "How this viewer has the right sidebar's tasks drawn, kept in this browser as the theme is; no server read." }],
    "src/lib/work-items.ts": [{ name: "TaskItem", reason: "What `useTaskItems` joins from a task's links and its item: the item's page and the name a group of tasks goes under." }],
    "src/lib/work-type.ts": [{ name: "WorkType", reason: "Which icon a compact task card shows, read off the words of the row's `statusNote`; no server read." }],
    "src/lib/files.ts": [
      { name: "AppConnection", reason: "The page's own base path and fetch, which `fsdev dev` serves it with, for reading a line's files outside the client; no server read." },
    ],
    "src/lib/attention.ts": ["Alert", "TeammateAttention"],
    "src/lib/looks.ts": ["TeammateColor", "BotFace", "BotStatus", "Look"],
    "src/lib/panel-tab.ts": [{ name: "PanelTab", reason: "Which of the panel's own tabs is open, kept per teammate in this browser; no server read." }],
    "src/lib/pull-requests.ts": [
      {
        name: "TeammatePullRequest",
        reason: "What the panel works out from the coding board's rows: each pull request a run session's record holds (the row's `recordedPullRequests`), once, joined to the newest task whose run recorded it.",
      },
      { name: "PullRequestStanding", reason: "The one word a pull request's badge says, worked out by `pullRequestStanding` from its state, its checks and its reviews." },
    ],
    "src/lib/rail.ts": [{ name: "RailPin", reason: "A pin as the rail draws it: an id kept in this browser, joined to the teammate or the session it names." }],
    "src/lib/mentions.ts": [
      { name: "MentionedItem", reason: "One of a plugin's items joined with the read of its text that its plugin names: what a message box attaches." },
      { name: "FoundItems", reason: "What `useFoundItems` joins from each plugin's own find view: a group of the @ list and ⌘K. No view answers for several plugins." },
    ],
    "src/lib/settings-fields.ts": [{ name: "Draft", reason: "What the Settings screen holds while a person edits: each setting as its control takes it, text as typed; no server read." }],
    "src/lib/status.ts": ["StatusInputs", "Status", "Need"],
    "src/lib/task-button.ts": [
      { name: "TaskPress", reason: "What pressing a task's one button sends, worked out from the task and the words typed; no server read." },
      { name: "TaskButton", reason: "The button's words and its press, for the sheet to draw." },
      { name: "TaskFootState", reason: "The foot `taskButton` works out: its box, its button and the one choice beside it." },
    ],
    "src/lib/task-presentation.ts": ["TaskPresentation"],
    "src/lib/theme.ts": ["Theme"],
  },
};
