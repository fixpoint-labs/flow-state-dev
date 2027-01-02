/**
 * The vocabulary glossary: one word per framework concept, and every rule the vocabulary checks
 * enforce about it. Read it before you name a public thing.
 *
 * This file is the source. The three vocabulary checks import it and keep only how they find a
 * word (their file walk, their encodings, their report):
 *
 *   - the sweep,          `goals/vocabulary/one-word-per-thing/sweep.mjs`
 *   - the Workforce guard, `scripts/check-retired-terms.mjs`
 *   - the side-chain check, `scripts/validate-side-chain-vocabulary.mjs`
 *
 * A word is retired, exempted or un-retired by editing an entry here, and every check enforces the
 * edit on its next run. No check, skill, goal or script restates a rule from this file.
 *
 * ## How the file reads
 *
 * 1. {@link ENTRIES}: each term, what it means, the decision behind it, and the words it retires.
 *    The published glossary page defines every entry flagged `published: true`.
 * 2. {@link EXEMPTIONS}: each place a retired word is kept on purpose, with its reason.
 * 3. Where the checks read: {@link CONTRIBUTOR} (both, for names), {@link EXCLUDE} (the sweep), {@link AREAS}
 *    (the guard).
 *
 * ## Retiring a word
 *
 * Add it to the entry that says what to use instead:
 *
 *     retires: [{ name: "isInProcessDispatcher" }],
 *
 * A retirement with no `check` is a whole-word name match, refused by both the sweep and the
 * guard. One that names a `check` uses that check's matcher: `"sweep"` (a `pattern` over `files`),
 * `"guard"` (a global `re`, optionally on Workforce's `ground` only), `"side-chain"` (an identifier,
 * matched on the syntax tree), or `"tree"` (the guard's scan of every in-scope file for a declared
 * name and a page's prose).
 *
 * `reach` is `"name"` (an identifier or a term, read in every tree the checks read, the contributor
 * trees included; the default) or `"meaning"` (an English word refused in one sense, read in code
 * and published pages only).
 *
 * ## Keeping a word
 *
 * Add an exemption that names the retirements it keeps and why. Never widen one to go green:
 * rename the line. A line that names a retired word on purpose (a legacy reader, a refusal) can
 * instead carry {@link REFUSAL_MARKER}, which the sweep counts and does not fail.
 *
 * This file names every retired word on purpose, so every check excludes it by a named rule.
 */

/** FIX-1875's marker for a line that names a retired word on purpose. One spelling repo-wide. */
export const REFUSAL_MARKER = "retired-name-refusal";

// ---------------------------------------------------------------------------------------------
// File scopes the entries below use. A sweep retirement's `files` is one of these.
// ---------------------------------------------------------------------------------------------

// A lab or an example is read like a package (FIX-2354).
const CODE = /^(packages|apps|labs|examples)\/.*\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/;
const PUBLISHED = /^(apps\/docs\/docs\/.*\.(md|mdx|svg)|packages\/[^/]+\/README\.md|docs\/architecture\/.*\.md)$/;
const CODE_OR_PUBLISHED = new RegExp(`${CODE.source}|${PUBLISHED.source}`);
const PENDING_NOTES = /^(\.changeset\/.*\.md|goals\/.*\.(md|mts|ts))$/;
const CODE_PUBLISHED_OR_NOTES = new RegExp(`${CODE_OR_PUBLISHED.source}|${PENDING_NOTES.source}`);

/**
 * The trees a contributor or an agent reads: the contributor docs, the skills and workflows, the
 * root instruction files, the pending release notes, and the notes beside a lab or an example.
 * Both checks read them for retired names, never for English meanings (FIX-2354 D1).
 */
const CONTRIBUTOR = /^(docs\/contributing\/|\.agents\/|docs\/(philosophy|objectives)\.md$|docs\/mechanisms\/|(CLAUDE|AGENTS|CONTRIBUTING|README)\.md$|\.changeset\/[^/]+\.md$|(labs|examples)\/.*\.(md|mdx)$)/;

/** Where a retirement of each reach is read by the sweep, when it names no `files` of its own. */
const REACH_FILES = { name: CODE_PUBLISHED_OR_NOTES, meaning: CODE_OR_PUBLISHED };

/** Where an app's old name is refused: code, goals' code, scripts, CI and the contributor docs. Published pages change at release, and a goal's `goal.md` and `docs/contributing/docs-revamp/` record what was. */
const APP_NAME_FILES = new RegExp(`${CODE.source}|^(?:goals\\/.*\\.(?:mts|ts|mjs)|scripts\\/.*\\.(?:mjs|ts)|\\.github\\/.*\\.yml|\\.changeset\\/.*\\.md|docs\\/(?:architecture|contributing(?!\\/docs-revamp))\\/.*\\.md|\\.agents\\/.*\\.md|(?:CLAUDE|AGENTS|README)\\.md)$`);

/** FIX-2354: the contributor files that name the fixpoint-labs/agent-mailbox board, where agents outside a session talk. */
const AGENT_MAILBOX_FILES =
  /^(\.agents\/skills\/(agent-mailbox|epic-lifecycle|fsd-coding|issue-implement|issue-lifecycle|review)\/SKILL\.md|\.agents\/subagents\/issue-worker\.md|\.agents\/workflows\/(epic-wake\.js|verify\.mjs)|CLAUDE\.md|docs\/contributing\/(development-setup|orchestration|spec-template)\.md)$/;

/** FIX-2248: the goal folders that named a seat or a mailbox (or a person for the user), exact names only. */
const SEAT_MAILBOX_GOAL_NAMES = [
  "mailbox-boards",
  "multi-seat-collab",
  "workforce-mailboxes",
  "workforce-seats",
  "it-commits-from-the-seats-own-file",
  "it-keeps-its-rows-on-the-mailboxes-board",
  "it-wakes-the-seat-a-file-declared",
  "it-ships-an-artifact-a-person-can-open",
  "refuses-a-board-drain-onto-a-seat-it-is-outside",
  "a-person-talks-to-a-seat-a-mailbox-and-back",
  "agent-replies-in-the-mailbox",
  "it-routes-a-queue-to-the-seats-their-files-name",
  "it-hands-a-row-between-two-seats-in-view",
  "a-post-reaches-both-declared-seats",
  "a-seat-answers-from-its-own-document",
  "it-sends-a-turn-into-a-seat-session",
  "a-team-says-once-what-its-seats-are-told",
  "a-callers-own-agent-wins-every-seat",
  "a-non-agent-seat-receives-its-skills",
  "a-seat-reaches-the-documents-its-file-names",
];

/**
 * A row name: `row` or `rows` as a word part, camelCase or snake: `row`, `rows`, `taskRow`, `rowId`, `TRow`,
 * `TaskRowsPage`, `ROW_ID`. Not `arrow`, `narrow`, `Rowan`, `rowset`.
 */
const ROW_NAME = /(?:^|_)rows?(?:$|[A-Z_0-9])|Rows?(?:$|[A-Z_0-9])|(?:^|_)ROWS?(?:$|_)/;

// ---------------------------------------------------------------------------------------------
// 1. The terms
// ---------------------------------------------------------------------------------------------

/**
 * One entry per term: `term`, `means` (one sentence), `decision` (where it was decided),
 * `published` (the published glossary page defines it), and `retires` (the words it replaces).
 */
// fallow-ignore-next-line unused-export -- loaded by path from a copy in packages/core/test/vocabulary-glossary.test.ts
export const ENTRIES = [
  // Resource and status ----------------------------------------------------------------------
  {
    term: "Resource",
    means: "Named, schema-validated state; a resource in a collection is a resource, and `collection.get()` returns its `ResourceRef`.",
    decision: "Owner, 2026-11-06 (supersedes the 2026-11-02 collection-item call); FIX-2600",
    names: "xResourceStateSchema (the zod value), XResourceState (the stored data), XResourceRef (an instance), XCollectionRef (a collection's handle). Definitions keep their names (janitorResource, worktreesCollection). Row stays only in store adapters and visual UI list rows.",
    retires: [
      {
        id: "collection-row",
        check: "tree",
        // The whole tree (epic ER-6): every in-scope file, so a name left anywhere counts, not only a new one.
        // Row locals, parameters and properties are the exception, by the owner's staging (FIX-2631): only a
        // change's new ones count, until FIX-2632 renames the existing ones package by package.
        say: "the resource: XResourceState for what is stored, XResourceRef for one instance; XStatus for a lifecycle",
        anchor: ["ResourceRef", "XResourceState", "XResourceRef", "XCollectionRef", "XStatus"],
        // Code. The guard reads the names a file declares with TypeScript's parser (FIX-2631 D2) and keeps the
        // ones `rowName` matches. `treeKinds` count on every line of the tree: any type, interface, enum or class,
        // an exported function, variable or destructured binding, a name an export list binds, and a type
        // parameter. A local, a parameter, an import alias or a property is no name anyone meets yet, so it counts
        // only when a change adds it (`--added-since`): a file may not declare more row names than its base did.
        // A read (`entry.row`), an object key, a plain import and a plain re-export are uses, never counted.
        rowName: ROW_NAME,
        treeKinds: ["type", "class", "exported-value", "export", "type-parameter"],
        // What a refusal of an added row name says to use instead.
        sayAdded: "entry, or the resource's own name (taskEntry, task)",
        // Code. Any name built on CollectionItem, a use as well as a declaration: always a resource, wherever it sits.
        namesItem: /(?<![\w$])([\w$]*[Cc]ollectionItems?[\w$]*)/g,
        // Code. A lifecycle named State: a string-literal union (on one line or several) or a z.enum. State is scope or resource state only.
        declaresState: /(?<![\w$.])type\s+(\w*State)\s*=\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*\|?\s*["'`]|(?<![\w$.])(?:const|let|var)\s+(\w*State(?:Schema)?)\s*=\s*z\s*\.\s*enum\(|(?<![\w$.])enum\s+(\w*State)\s*\{/g,
        // Docs calling a resource in a collection a row: "collection row", "collection's row", "the row of the collection".
        prose: /\bcollection\s+rows?\b|\bcollection(?:'s|s')\s+rows?\b|\brows?\s+(?:in|of|from|inside|on)\s+(?:the\s+|a\s+|an\s+)?(?:[\w'-]+\s+){0,4}collection\b/i,
        // Every line of every in-scope file, code and pages alike: a resource's own noun, then row or rows.
        // "the subscription row", "a task's rows". The kept paths keep these too.
        phrases: /\b(?:subscription|schedule|poll|task|worker|project)(?:'s)?\s+rows?\b/i,
      },
    ],
  },
  {
    term: "User-visible resource",
    means: "A resource or collection its author marks with `userVisible: true`: users may be offered it in a list or a search an app draws, such as notes or documents. Without the mark it is internal, such as memory or an index. Not a permission: `client`, `llmReadable`, `secret` and a flow's `resourceVisibility` decide who may read.",
    decision: "Owner, 2027-01-01; FIX-3580 D2",
    retires: [],
  },
  {
    term: "Mention",
    means: "What a user names after an `@` in a message: a teammate, by words alone, or one of a plugin's items, whose text goes with the message as a file. A plugin offers its items with a fill of Workstation's `mentions` slot.",
    decision: "FIX-3580",
    retires: [],
  },
  {
    term: "Status",
    means: "A lifecycle enum (`WorktreeStatus`), with no `…Type` suffix.",
    decision: "Owner, 2026-11-06",
    retires: [],
  },
  {
    term: "State",
    means:
      "Scope state or resource state. Nothing else: a task has one stored status, in the words apps show, and no display state beside it.",
    decision: "Owner, 2026-11-06; FIX-2766 D1; FIX-3301 (the task's display state went: the view reads the stored status)",
    retires: [],
  },
  {
    term: "A session's resources",
    means:
      "What one session (or user, or org) holds of its scope's resources: for a session, the thing `ctx.resources.at({ session })` reaches. Said with the possessive and no noun: \"another session's resources\", \"session X's `notes`\", \"this session's `notes`\". A scope decides who shares a resource (each session has its own, each user, or the whole org), not how many copies exist: nothing is duplicated.",
    decision: "Owner, 2026-11-28 (FIX-2942)",
    // "Copy" in this sense only, at any scope: a session's, a user's or an org's own share. A real
    // duplicate (a cloned record, a cache's copy, a byte-equal installed file, a user's edited copy
    // of a standard worker) and a registered copy of a flow definition are other meanings and stay,
    // so the rule reads phrases that only this sense makes, never the bare word.
    retires: [
      {
        id: "session-copy",
        check: "guard",
        re: /\bsession['’]s cop(?:y|ies)\b|\bsessions['’] cop(?:y|ies)\b|\bhow many cop(?:y|ies) of\b|\bthe named cop(?:y|ies)\b|\bnamed-copy\b|\bnamed-session-copy\b|\bCopyCell\b|\bNamedCopy\w*|\bcaller['’]s (?:own )?cop(?:y|ies)\b(?! of (?:it\b|a standard worker|an edited)| under)|\b(?:user|org) or (?:user|org) cop(?:y|ies)\b|\bown empty cop(?:y|ies)\b/gi,
        say: "the possessive, no noun: another session's resources, this session's notes",
      },
    ],
  },
  {
    term: "Item",
    means: "A stream item: what a run streams back (`OutputItem`, `getItems`). Not a resource in a collection.",
    decision: "Owner, 2026-11-06",
    retires: [],
  },
  {
    term: "Data item",
    means: "The one stream item kind for structured content (`ctx.emit.data(dataType, value)`, `DataItem`). Code reads it by `dataType`: a routing decision, a task change, a received message. A client draws it only through a renderer registered for its `dataType`, which is how generative UI works; with none it stays invisible in the UI. It reaches the client and not model history unless `itemVisibility` says otherwise. There is no `component` item kind.",
    decision: "Owner, 2026-11-14 and 2026-11-15 (FIX-2738): the payload is `value` (`record`, `fact` and `payload` were rejected); one kind, the `component` item removed, a component is a dataType with a renderer",
    retires: [],
  },
  {
    term: "Line",
    means: "What a conversation screen draws: one `ItemLine` from React's `conversationLines(items, turns)` (user, assistant, steps, failed, stopped, suspension, data, item). The model decides each kind; a renderer decides only how it looks. Not workforce's coordinator `ConversationLine`, which is a line of a conversation's recent history read for the coordinator.",
    decision: "Owner, 2026-11-19 (FIX-2848): React's render stream becomes the conversation model, renamed with no alias; its type is `ItemLine` so it doesn't reuse `ConversationLine`",
    retires: [{ name: "buildItemRenderStream" }, { name: "ItemRenderSegment" }, { name: "BuildItemRenderStreamOptions" }],
  },

  // Dispatch, wait, ask and hand-off ----------------------------------------------------------
  {
    term: "Dispatch",
    means: "Start work on another worker. A task board's pass is a dispatch.",
    decision: "FIX-1876; FIX-2246",
    retires: [
      {
        id: "entry-name-upgrade",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // FIX-2246: the board's pass is dispatch, with no host-start rewrite of the old entry names and no
        // retired retry marker left to strip.
        pattern: /\b(runTaskBoard|upgradeWorkerEntryNames|EntryNameFlow|EntryNameRequest|EntryNameUpgradeOptions|EntryNameUpgradeStores|RETRY_OF)\b|upgrade-entry-names/,
      },
    ],
  },
  {
    term: "Wait",
    means: "What a turn does on a task it dispatched. A wait gate's id and resolver say `wait:`, a notice says `waitedOn`.",
    decision: "FIX-1876; FIX-2246",
    retires: [
      {
        id: "wait-mark-spellings",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // No reader takes the spellings from before the wait rename.
        pattern: /(?<=["'`])ask:|\b(LEGACY_WAIT_GATE_REASON|withMigratedWait)\b|\bnotice\.asked\b/,
      },
    ],
  },
  {
    term: "Ask",
    means:
      "A blocking question, with two tools: `askUser` to a person (an approval, a review, a clarifying question) and `askSession` to a worker's session. Never delivering work.",
    decision: "FIX-1876 D3; FIX-3300 (owner, 2026-12-17: one ask, two tools)",
    retires: [
      {
        id: "ask-symbol",
        check: "sweep",
        files: CODE,
        // Any identifier built on "ask": parkOnAsk, AskEndedError, hasAskSweeper, ASK_GATE_REASON,
        // askGateId, parkTaskOnAsk, asked_task, gate_ask_1. Each alternative needs a capital A, a
        // word start or an underscore before "ask", so "task" never matches. A person's ask is kept.
        // FIX-3300 admits exactly the two tools' names, `askUser` and `askSession`, as identifiers
        // and tool names; every other name built on ask, one built on those two included, stays refused.
        pattern: /\b(?!(?:askUser|askSession)\b)(ask[A-Z]\w*|\w*Ask\w*|ASK_\w+|\w+_ASK\w*|asked?_\w+|\w+_ask(ed)?(_\w+)?)\b/,
        pathName: /(^|\/)(ask-|[^/]*-ask[-.])[^/]*$/,
      },
      {
        id: "ask-symbol-in-docs",
        check: "sweep",
        files: PUBLISHED,
        // The same identifiers where a page or README names them in backticks; the two tools' names are kept.
        pattern: /`[^`]*\b(?!\w*[Tt]ask)(?!(?:askUser|askSession)\b)(ask[A-Z]\w*|\w*Ask\w*|ASK_\w+)\b[^`]*`/,
      },
      {
        id: "ask-mark",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // The persisted marks: a task's `ask` field, the run-once keys, the notice flag.
        pattern: /(\??\.ask\b(?!\w)|\bask\??:\s*(z\.|\{|undefined)|fsd\.ask\.|\basked:\s*true\b)/,
      },
      {
        id: "ask-prose",
        check: "sweep",
        reach: "meaning",
        files: CODE_OR_PUBLISHED,
        // "ask" for delivering work. A question to a person is the only meaning kept.
        pattern: /\b(an|every|each) ask\b|\basks? (gate|resume|binding|marker|option)s?\b|\basked (task|row|worker|turn|colleague)s?\b|\basker\b|\bthe ask\b(?! (card|inbox))|\b(task|work|row)s? (it|they|you|a turn|the turn) asked for\b/i,
      },
    ],
  },
  {
    term: "Hand-off",
    means: "A session that was doing the work passes it to another session, mid-work. Never delivering new work.",
    decision: "FIX-1876 D3",
    published: true,
    retires: [
      {
        id: "handoff-symbol",
        check: "sweep",
        files: CODE,
        // Any identifier built on "hand off": createHandOff, handedOffTaskPredicate, abortHandoff.
        pattern: /\b\w*(HandOff|Handoff|handOff|handoff|HandedOff|handedOff|hand_off|handed_off|HAND_OFF|HANDED_OFF)\w*\b|["'`]handed-off["'`]/,
        pathName: /(^|\/)[^/]*hand-?off[^/]*$/,
      },
      {
        id: "handoff-symbol-in-docs",
        check: "sweep",
        files: PUBLISHED,
        pattern: /`[^`]*(\w*(HandOff|Handoff|handOff|handedOff)\w*|handed-off)[^`]*`/,
      },
      {
        id: "handoff-prose",
        check: "sweep",
        reach: "meaning",
        files: CODE_OR_PUBLISHED,
        // "hand-off" for delivering new work. Mid-work hand-off is the only meaning kept.
        pattern: /\bhand(-| )?offs?\b|\bhanded[- ]off\b|\bhand(s|ing)? (it |them |the \w+ |a \w+ |work )?off\b/i,
      },
    ],
  },

  // Dispatcher, flow runner and claim order ---------------------------------------------------
  {
    term: "Dispatcher",
    means: "The dispatcher block, and only it.",
    decision: "FIX-2245",
    retires: [
      // A board's rule for the next task is a ClaimOrder; what decides where a flow action runs is a
      // FlowRunner. Their old names are bare, so the sweep and the guard both refuse them (FIX-2354).
      ...[
        "TaskDispatcher",
        "fifoDispatcher",
        "topologicalDispatcher",
        "priorityDispatcher",
        "runOwnerDispatcher",
        "TaskBoardDispatcherInput",
        "resolveDispatcher",
        "FlowDispatcher",
        "InProcessDispatcher",
        "InProcessDispatcherDeps",
        "createInProcessDispatcher",
        "isInProcessDispatcher",
        "createWorkerDispatcher",
        "CreateWorkerDispatcher",
        "createWorkerDispatcherOptions",
        "CreateWorkerDispatcherOptions",
        "WorkerDispatcher",
        "usesExternalDispatcher",
      ].map((name) => ({ name })),
      {
        id: "dispatcher-paths",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // The old files and folders, by path and where a line names one.
        pattern: /tasks\/dispatchers\/|in-process-dispatcher/,
        pathName: /(^|\/)(in-process-dispatcher\.ts|run-owner-dispatcher\.spec\.ts)$|\/tasks\/dispatchers\/|^packages\/engine\/src\/transports\/dispatcher\.ts$|^packages\/bullmq\/(src|test)\/dispatcher\.(test\.)?ts$/,
      },
    ],
  },
  {
    term: "Job queue",
    means: "What carries a flow action to be run by another process (`createFlowState({ jobQueue })`, `bullmqJobQueue`). Its modes say which sides a process runs: `enqueue-only`, `process-only` or `colocated`.",
    decision: "FIX-2751",
    retires: [
      {
        id: "queue-worker-names",
        check: "sweep",
        // The queue was a "worker", which collided with Workforce workers. The user docs and package
        // READMEs follow at release (release-docs), so this reads code and the architecture docs only.
        files: new RegExp(`${CODE.source}|^docs/architecture/.*\\.md$`),
        pattern:
          /\b(bullmqWorker|BullmqWorkerOptions|BullmqWorkerAdapter|WorkerAdapter|WorkerMode|WorkerHandle|startWorker|createFlowWorker|CreateFlowWorkerOptions|FlowWorkerDeps|createWorkerRunner|CreateWorkerRunnerOptions|createScheduleDispatchWorker|CreateScheduleDispatchWorkerOptions|resolveWorkerConnection)\b|\b(dispatch|worker)-only\b/,
        pathName: /^packages\/bullmq\/(src|test)\/worker(-default-write)?\.(test\.)?ts$/,
      },
    ],
  },
  {
    term: "Scheduler",
    means: "What decides when the app's one schedule tick runs (`createFlowState({ scheduler })`, `SchedulerAdapter`, `ScheduleTicker`). The default is the engine's local cron, held by one process through a store lease; `vercelScheduler()` runs the tick from one Vercel Cron route; `scheduler: false` turns scheduling off.",
    decision: "FIX-2752",
    retires: [
      {
        id: "per-host-schedule-tick-names",
        check: "sweep",
        // Each host had its own way to fire schedules; the engine's one tick replaces them all. The user
        // docs and package READMEs follow at release (release-docs), so this reads code and the
        // architecture docs only.
        files: new RegExp(`${CODE.source}|^docs/architecture/.*\\.md$`),
        pattern:
          /\b(serveScheduleTicks|startScheduleTick|registerStaticSchedules|createScheduleDispatchProcessor|createBullmqScheduleIndex|createGetToPostCronShim|createScheduleTickHandler)\b/,
      },
    ],
  },
  {
    term: "Schedule session",
    means: "The one session every fire of a `per-schedule` schedule runs in. The scheduled dispatch derives its id from the org and user the fire runs as, the flow instance and the schedule id, under the reserved prefix `fsd-schedule.` (colon-free, beside the write session's `fsd-write.`): only the scheduled dispatch creates it or runs in it, and its owner lists and reads it. The flow's `session.retention` caps its history.",
    decision: "FIX-2886 D1",
    retires: [],
  },
  {
    term: "Internal session",
    means: "A session reserved to the server's own runs, for an id server code derives from values a caller can know (a Workforce boot's inventory writer session: its writer flow, org and user). Its id carries the reserved prefix `fsd-internal.` (colon-free, beside `fsd-schedule.` and `fsd-write.`): no client creates it or sends to it on any flow, a transport dispatch names it only from the `internal` source, an in-process `runAction` runs in it, and its owner lists and reads it.",
    decision: "FIX-3141",
    retires: [],
  },
  {
    term: "Schedule session option",
    means: "Where a schedule's fires run: `session: \"per-fire\"` (the default, a one-off run per fire) or `session: \"per-schedule\"` (one schedule session), on a schedule or on `createResourceCollectionScheduleResolver`. A preset, never an id; not the flow's `session` config, which declares the flow's session state and retention.",
    decision: "FIX-2886 D1",
    retires: [],
  },
  {
    term: "oneOffSessionId",
    means: "The one maker of a one-off session id (`oneOffSessionId()`, from `@flow-state-dev/core/helpers`): a fresh `ephemeral_…` id for a run that is a session of its own. A one-shot send passes it; the webhook route, the scheduled endpoint (`per-fire`) and the MCP adapter call it for a run with no session. The prefix is display-only: the navigator folds those sessions under \"One-off runs\" (`isOneOffSessionId`).",
    decision: "FIX-2907 D3",
    retires: [],
  },
  {
    term: "session-required",
    means: "The HTTP action route's refusal of a send that names no session: `400 { error: \"session-required\" }`, before the flow is looked up, the caller resolved or anything written. Every request names its session; the server never makes one up for a caller that could have named it.",
    decision: "FIX-2907 D1",
    retires: [],
  },
  {
    term: "SessionRequiredError",
    means: "What `runAction`, `createExecutionContext` and `host.dispatch` throw for a run with no session id (code `session-required`), before anything is registered or written. Exported from `@flow-state-dev/engine/host`.",
    decision: "FIX-2907 D1",
    retires: [],
  },
  {
    term: "legacy-sessionless-request",
    means: "The refusal of running again a request recorded before every request named its session (`LegacySessionlessRequestError`, a `409` over HTTP): a resume, a continuation, a recovery retry, a wake or a queued job. Such a record is still read and stopped; a stop settles a parked one `aborted` without running it.",
    decision: "FIX-2907",
    retires: [],
  },
  {
    term: "Flow runner",
    means: "What decides where a flow action runs (`FlowRunner`).",
    decision: "FIX-2245",
    retires: [],
  },
  {
    term: "Claim order",
    means: "A task board's rule for which task is claimed next (`ClaimOrder`).",
    decision: "FIX-2245",
    retires: [],
  },
  {
    term: "A session's task board",
    means:
      "The tasks one session holds on a session-scoped task board: `ctx.fns.<name>` is this session's, `ctx.fns.<name>.at({ session })` another session's, `.acrossSessions()` every session's the caller may reach, and `ctx.fns.<name>.task()` names the board a claimed task sits on. A worker flow's is installed by `workerFlow` and goes by `WORKER_TASK_BOARD_ID`.",
    decision: "Owner, 2026-11-28 (FIX-2946); FIX-3303 names it a task board, and `workerFlow` installs a worker flow's",
    // A board is kept per session, never per partition of one user's ledger. `partitionBy` itself stays
    // until the skills library's goes (FIX-2948).
    retires: [
      {
        id: "board-partition-names",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        pattern: /\b(boardAboveOf|findTaskPartitions|TaskPartitionContext|TaskPartitionFn|filerResolver|legacyFiler|filingPartitionOf)\b/,
      },
      {
        id: "session-board-builder",
        check: "sweep",
        // Code only: the published pages change at release (`release-docs`).
        files: CODE,
        // FIX-3303: a worker flow declares its entry points and `workerFlow` installs its task board; the
        // bare-board names it and its neighbours had are renamed with `Task` or `Message` in them.
        pattern: /\b(defineSessionBoard|SessionBoard|SessionBoardOptions|filingConversationBoard|SessionDoorBoard|runBoardSegment|defineConversationBoard|createCheckBoard|TaskToolActionsBoard|openPairBoard)\b/,
      },
    ],
  },

  {
    term: "Board",
    means:
      "A record workers share, of two kinds: a task board (the tasks a session or a ledger holds) and a message board (the messages between workers). A public name always says which, `taskBoard` or `messageBoard`, never a bare board.",
    decision: "Owner, 2026-12-17 (FIX-3318): boards are resources that track things, so the concept isn't the task board's alone; FIX-3303 renames the bare-board names and adds the sweep",
    retires: [
      {
        id: "bare-board-export",
        check: "sweep",
        // A published package's own source: what it can export. A lab's or an example's names, and a
        // page's prose, are not swept (prose has too many fair uses; pages change at release).
        files: /^packages\/[^/]+\/src\/.*\.(ts|tsx|mts|cts)$/,
        // An exported name ending in `Board` says which: `…TaskBoard` or `…MessageBoard`. A name about a
        // board (`tasksUnderOnBoard`, `collectionOfBoard`, `postToBoard`) is not a board, and is kept.
        // The declared name only: a string a declaration holds (a view's id) is not a name.
        pattern: /^\s*export\s+(?:(?:declare|default|async|abstract)\s+)*(?:(?:const|let|var|function\*?|class|interface|type|enum)\s+\w*|(?:type\s*)?\{[^}]*?\b\w*)(?<![Tt]ask|[Mm]essage|Of|On|To|Under)Board\b(?![\w$])/,
      },
    ],
  },
  {
    term: "Message board",
    means:
      "A user-scoped record of attributed messages between workers: two members for a pair (`pair:<a>:<b>`, the ids sorted), N for a workgroup. Its messages are the message log's rows, each carrying its `messageBoardId`; the board keeps its members and a window of its latest row ids. Each member reads it from its own side, in a session of its own on the board: its own messages as the assistant's, everyone else's as the user's, named. Who sent a message is the server's, never a tool's input. Not a channel (the DOM's `MessageChannel`), a thread (a routine's) or a shared conversation (a person's worker conversation).",
    decision: "Owner, 2026-12-17 (FIX-3318 D1 and its name)",
    retires: [],
  },
  {
    term: "Workgroup",
    means:
      "A message board a workstream opens for the owner's workers it names, fixed when it opens: `workgroup:<the workstream's session id>`, one per workstream. Each member works in a session of its own on it; a tell or `askSession` to another member there goes on its board, and a task for a member names it as `target`, so it runs in the member's session there. Not a team (a group of workers in files) and not a project.",
    decision: "FIX-3311 (epic FIX-3307): the owner's answer to teammates' sessions filling up",
    published: false,
    retires: [],
  },
  {
    term: "A session's message board",
    means:
      "The message board a worker's session is on: its readonly `messageBoardId`, set when a message's dispatch opens the session. A turn there reads the board's window as its history; no tool names the board, and the person's list of conversations leaves the session out. The sibling of a session's task board.",
    decision: "FIX-3318 D3",
    retires: [],
  },

  // Tasks and holds ---------------------------------------------------------------------------
  {
    term: "Hold",
    means:
      "What a task that isn't moving waits on. Its status is `waiting`, and its holds say on what: a person (a question, `askUser`, `ctx.suspendForUser`), an outside event, or the board itself (its release, the work its turn filed, its request's stop). A task about to run is `queued`, not waiting.",
    decision: "FIX-2183; FIX-2317; FIX-3301 (one waiting status beside the holds that say why)",
    retires: [
      {
        id: "not-moving-marks",
        check: "sweep",
        files: CODE,
        // FIX-3301: "not moving" is the `waiting` status and its holds; the mark beside it and the view's own status word went.
        pattern: /\b(keptOpenBy|setKeptOpenBy|taskKeptOpenBySchema|TaskKeptOpenBy|TaskViewStatus)\b/,
      },
      {
        id: "hold-names",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // FIX-2183: what keeps a running task open is keptOpenBy, a request's right on its task is its claim.
        // FIX-2317 brought a task's holds back, so only the names neither change kept stay retired here.
        pattern: /\b(HoldAsk|HoldReleaser|HoldAnswer|MAX_HOLD_PROMPT|refuseWhenHeld|answerHold|done_without_question|waitingOn|TaskWaitingOn|setWaitingOn|filedWorkHolds|holdsItsFiler|heldTask|heldTaskId|heldRowOf|ticketHoldsRow|holderSessionId|holderOf)\b|\bno-such-hold\b/,
      },
      {
        id: "hold-prose",
        check: "sweep",
        reach: "meaning",
        files: PUBLISHED,
        // FIX-2183: no task is "held on questions"; FIX-2317: a question is one kind of hold on its task.
        pattern: /\bheld on (a|its|the) questions?\b|\bheld on questions\b/i,
      },
      {
        id: "question-hold-names",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // FIX-2317: the task's list is `holds`, and a request's stop for a person is `suspendForUser`;
        // FIX-3300: a worker's question is `askUser`.
        pattern: /\b(TaskQuestion|taskQuestionSchema|RowQuestion|rowQuestionSchema|SuspensionQuestion|suspensionQuestionSchema|RowQuestionSource|SuspensionQuestionSource|InboxQuestion|QuestionCloser|QuestionChange|QuestionWriteResult|openQuestions|hasOpenQuestion|openRowQuestions|isRowQuestion|isSuspensionQuestion|suspensionQuestionOf|questionsDue|nextQuestionDue|newRowQuestions|questionWrite|payQuestionDeadlines|questionDueMs|questionOfSuspension|openUserQuestions|whileQuestionOpen|refuseWithOpenQuestion|createAskQuestion|createWaitForUserTool|waitForUser\w*|WaitForUser\w*|askQuestion)\b|wait-for-user/,
      },
    ],
  },
  {
    term: "Task tools",
    means: "The filer's tools: `createTask` files, `getTask` and `listTasks` read, `updateTask` changes or cancels.",
    decision: "FIX-2243",
    retires: [
      {
        id: "task-tool-names",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // The old task tools and the question and review parks are gone with no new name.
        pattern: /\b(addTasks?|readTask|cancelTask|dispatchTask|assignTask|failTask|blockTask|completeTask|answerTask\w*|(create)?[Pp]arkOnQuestion|parkedOnQuestion|awaitReview|unparkAndDrain|onReview|answerQuestion)(_\w+)?\b/,
      },
    ],
  },
  {
    term: "Task input schema",
    means:
      "What a worker flow's tasks take, declared on its `onTaskReceived` entry (`workerTaskEntry({ inputSchema: taskInputSchema(schema, { serverOwned, fill, refuse, check, project }) })`): checked at every write that files a task for one of its workers or moves one onto it, parsed again at claim, and shown to a filer by `listDelegates` as `inputSchema` (JSON Schema, without its server-owned fields). Called an input schema, never an input: a task's `input` is the value it is checked against. A server-owned field is dropped from what a filer sends and written by the flow's `fill`, never refused. A flow that declares none takes any object.",
    decision: "FIX-2894 (epic FIX-2876 ER-9); its `project` replaces the removed `needsProject` hire option",
    retires: [],
  },
  {
    term: "Routed task",
    means: "A coordinator's post; the message it routes is named by the request that carried it (`messageRequestId`).",
    decision: "FIX-2246",
    retires: [
      {
        id: "routed-task-names",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // The post entries, the post reader and the old post id are gone.
        pattern: /\b(onDelegatedPost|isPostRow|onPostSettled|postCancelled|RoundPost|postId|legacyPostRowId)\b/,
      },
    ],
  },
  {
    term: "Message budget",
    means: "The workforce kit's `messages.budget`: the one budget a user's line starts.",
    decision: "FIX-2246",
    retires: [
      {
        id: "message-budget",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // It was a hop limit.
        pattern: /\b(hopLimit|DEFAULT_MESSAGE_HOP_LIMIT|hop_limit)\b/,
      },
    ],
  },
  {
    term: "Loop check",
    means:
      "The cheap model call that reads each window of 6 worker messages in a chain and says whether they make progress (`messages.check`). No progress pauses the chain (a send's line says `paused`) until a user's line; a failed call lets the send go. The message budget stays the backstop.",
    decision: "FIX-3159",
    retires: [],
  },
  {
    term: "Split",
    means: "A task split into pieces on the task board, with no board, settle or cancel of its own.",
    decision: "FIX-2246",
    retires: [
      {
        id: "split-leftovers",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // The split's board, settle and cancel, gone with no new name.
        pattern: /\b(delegationBoard|settleSplitTask|cancelSplitPieces)\b/,
      },
    ],
  },
  {
    term: "Session factory",
    means: "What `workerFlow` installs on a worker flow: its session's task board and entries. Never a kit: a kit is the installable unit (see Kit).",
    decision: "FIX-2246; narrowed by FIX-2619 (epic FIX-2618 O5)",
    retires: [
      {
        id: "session-factory",
        check: "sweep",
        reach: "meaning",
        files: CODE_OR_PUBLISHED,
        // Only the session-factory sense. `the kit`, `const kit` / `this kit` and `kit.x` are the
        // installable unit's ordinary spelling since O5 named it kit, so they are no longer refused.
        pattern: /\b(filing|session|task-filing|manager) kits?\b/i,
      },
    ],
  },
  {
    term: "Follow-up",
    means: "What a finished task takes (`followUpOf`). The reopened task is a retired shape, read only on its marked lines.",
    decision: "FIX-2246",
    retires: [
      {
        id: "reopened-shape",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // Exact identifiers, never a reopen prefix: the Inbox's reopened stays.
        pattern: /\bREOPENED_STEER\b|\brow\.reopened\b|\breopened: (true|\{)|"reopened"/,
      },
    ],
  },
  {
    term: "Message",
    means: "What one worker sends another through Workforce's messaging.",
    decision: "FIX-2070; FIX-2242 D2",
    retires: [
      {
        id: "message-names",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // The old tool, entry, relay and refusals. The entry's first names are swept as
        // receiveProblem/receiveEntry/RECEIVE_ENTRY, never a bare `receive`.
        pattern:
          /\b(onWorkerMessage|messageWorker|MESSAGE_WORKER_TOOL|WORKER_MESSAGE_ENTRY|workerMessageEntry|sendWorkerMessage|SendWorkerMessage|takesWorkerMessages|messageWorkerInputSchema|workerMessageInputSchema|WORKER_MESSAGES_SEEN_STATE|workforceRelayTo|takes_tasks_only|no_turn|answerTo|receiveProblem|receiveEntry|RECEIVE_ENTRY)\b/,
      },
      {
        id: "message-reply-to",
        check: "sweep",
        // Core's dispatcher keeps the word for its own fields, so only Workforce and the pages.
        files: new RegExp(`^packages\\/workforce\\/.*\\.(ts|tsx|mts)$|${PUBLISHED.source}`),
        pattern: /\breplyTo\b/,
      },
    ],
  },
  {
    term: "Tell",
    means: "A message that lets another session know something: news, wanting no reply and never carrying work. Work a teammate can do is a task; a question only the user can answer is an ask.",
    decision: "FIX-3299",
    retires: [
      {
        id: "tell-names",
        check: "sweep",
        files: new RegExp(`${CODE.source}|^docs\\/architecture\\/.*\\.md$`),
        // The tool's old name and its reply-owed pass. A tell that names an option a message
        // once took is refused by name, on a line that carries the marker.
        pattern:
          /\b(SEND_MESSAGE_TOOL|sendMessageInputSchema|defineSendMessageMixin|replyRequested|payReplyDebts|owedRepliesOf|WORKER_REPLIES_OWED_STATE|RECEIVED_REPLY_OWED_STATE)\b/,
      },
      {
        id: "tell-tool-name",
        check: "sweep",
        // The tool's name as a string, where it names the tool. Elsewhere `sendMessage` is the
        // delivery function, which keeps its name, or an unrelated action.
        files: /^(packages\/(workforce|workstation|ui|react)|apps\/testbed|labs)\/.*\.(ts|tsx|mts|md)$/,
        pattern: /["'`]sendMessage["'`]/,
      },
    ],
  },

  // Workforce's words -------------------------------------------------------------------------
  {
    term: "User",
    means: "A person, signed in, always inside one org. Every action is taken by one user.",
    decision: "FIX-2151; Workforce BR-5",
    published: true,
    retires: [
      {
        id: "human-reasons",
        check: "sweep",
        files: CODE_PUBLISHED_OR_NOTES,
        // The suspension reasons say user. SuspensionReason's open `string & {}` arm compiles a missed one,
        // which then silently becomes a custom reason, so the exact strings are retired.
        pattern: /\bhuman_(approval|input)\b/,
      },
      { id: "person", check: "guard", ground: "workforce", re: /\bpersons?\b|\bperson's\b/gi, say: "user, where it means the signed-in user" },
    ],
  },
  {
    term: "Worker",
    means: "A configuration with an owner that names the flow it runs on and carries its own instructions, skills and tools. Never a seat.",
    decision: "Workforce vocabulary; FIX-2248",
    published: true,
    retires: [
      // "Seat" matches at the start of a word part, so `leaseAtClaim` and `closeAt` are not seats. It has no exemption.
      { id: "seat", check: "guard", re: /(?<![a-z])[Ss]eat|(?<=[a-z0-9])Seat|SEAT/g, say: "worker; on a task board, assignee" },
      { id: "owner-pin", check: "guard", ground: "workforce", re: /owner[ _-]?pins?/gi, say: "access to the worker" },
      { id: "flow-instance", check: "guard", ground: "workforce", re: /flow[ _-]?instances?/gi, say: "worker, where it means a worker" },
      {
        id: "seat-mailbox-goal-names",
        check: "sweep",
        files: CODE_PUBLISHED_OR_NOTES,
        pattern: new RegExp(`(?<![\\w-])(${SEAT_MAILBOX_GOAL_NAMES.join("|")})(?![\\w-])`),
        pathName: new RegExp(`(^|/)(${SEAT_MAILBOX_GOAL_NAMES.join("|")})/`),
      },
    ],
  },
  {
    term: "Assignee",
    means: "Who a task goes to: an entry in a task board's workers, or a name the board's assignee check accepts.",
    decision: "Workforce vocabulary",
    published: true,
    retires: [],
  },
  {
    term: "claimsUnassigned",
    means:
      "An `AssigneeRoster` flag: the board's default worker claims a task with no assignee, so a model's `createTask` may file one unassigned. Absent or false, the task goes to the roster's `soleAssignee()`, or the call is refused with `assignee_required`.",
    decision: "FIX-2735: an unassigned task is filed only where something will run it; strict when absent",
    retires: [],
  },
  {
    term: "Worker flow",
    means: "The flow a worker runs on.",
    decision: "Workforce vocabulary (BR-10)",
    published: true,
    retires: [{ id: "kind", check: "guard", ground: "workforce", re: /kind/gi, say: "worker flow, where it means the flow a worker runs on" }],
  },
  { term: "Standard worker", means: "A worker every user has, read from the installation's files and the same for everyone.", decision: "Workforce vocabulary", published: true, retires: [] },
  { term: "Fork", means: "Copies a standard worker into a worker of your own, starting from its configuration.", decision: "Workforce vocabulary", published: true, retires: [] },
  {
    term: "Roster",
    means: "The workers one user has, standard ones included.",
    decision: "Workforce vocabulary",
    published: true,
    retires: [{ id: "hired-roster", check: "guard", re: /hired[ _-]?roster/gi, say: "roster" }],
  },
  {
    term: "userSession",
    means:
      "A worker's setting, and a field on its roster entry: how apps offer the worker to its user by default. `ongoing` is one long-lived session, `as-needed` (what leaving it out means) a session for each piece of work, `none` no conversation at all, since its work comes by task, routine or message. It refuses nothing: any worker's session still opens, and answers if its flow does. It is not `hears`, a flow's word on where another worker's message may land, though a flow with `hears: \"task-sessions\"` always reads as `none`. Nor is it a delegate's `session: \"ongoing\"`, the one session a delegate keeps for the tasks of one conversation or workgroup: neither sets the other.",
    decision: "FIX-3349 D1, D2",
    // Not published until the release that ships it.
    retires: [],
  },
  {
    term: "Coordinator",
    means: "A worker that hands each message to its delegates as routed tasks. Never a mailbox.",
    decision: "Workforce vocabulary; FIX-2248 WR-7",
    published: true,
    retires: [
      { id: "mailbox", check: "guard", re: /mailbox/gi, say: "coordinator; a member is a delegate" },
      {
        id: "post-to-mailbox",
        check: "sweep",
        files: CODE_PUBLISHED_OR_NOTES,
        pattern: /post-to-mailbox|postToMailbox/,
      },
    ],
  },
  {
    term: "Delegate",
    means: "A worker a conversation may delegate to, and the only workers it can give work to.",
    decision: "Workforce vocabulary",
    published: true,
    retires: [
      {
        id: "member",
        check: "guard",
        ground: "workforce",
        re: /\b[Mm]embers?\b|\bMEMBERS?\b|[Mm]ember(?=[A-Z_])|(?<=[a-z])Members?\b/g,
        say: "delegate, where it means a mailbox member",
      },
      { id: "thread", check: "guard", ground: "workforce", re: /\bthreads?\b/gi, say: "the delegate's session, where it means a mailbox thread" },
    ],
  },
  { term: "Delegation", means: "Handing work to one of your delegates, checked against your roster.", decision: "Workforce vocabulary", published: true, retires: [] },
  {
    term: "Door",
    means: "`respond`, the one public action that takes a message to a worker, on every worker flow.",
    decision: "Workforce vocabulary; FIX-2246",
    published: true,
    retires: [
      {
        id: "worker-run-door",
        check: "sweep",
        files: /^(packages\/workforce\/(src\/.*\.ts|README\.md)|apps\/docs\/docs\/workforce\/.*\.mdx?)$/,
        // The worker contract requires respond.
        pattern: /\bactions: \{ ?run:|`run` \(public\)|wrapped turn for `run`/,
      },
      {
        id: "message-door",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        // The harness message door and the mark it kept are gone; harnessSessionDoor replaced it.
        pattern: /\b(parkedForTurn|messageDoor|harnessMessageDoor)\b/,
      },
    ],
  },
  { term: "Project", means: "A body of work, private to you or shared with your org.", decision: "Projects vocabulary (`@flow-state-dev/projects`; FIX-3312 moved it out of Workforce)", published: true, retires: [] },
  {
    term: "Workstream",
    means:
      "Work that runs in milestones to a checked done: one session of the workstreams kit's flow, opened by key from an app's own event, with a progress entry anyone in the organization reads and only its owner writes. Not a task, and not an area of a project.",
    decision: "FIX-3309 (epic FIX-3307 ER-9): rewritten for the workstreams kit; Workforce's project workstreams are gone (FIX-3310)",
    published: true,
    retires: [],
  },
  {
    term: "Work item",
    means:
      "The one shared record of a piece of work: what it's for, how far it is, who has it and what it waits on. Anyone in the organization reads it, and it outlives the tasks and sessions that work on it. One that follows a source outside, such as a pull request, closes only when its source says so; any other closes when a person or its type's check says it's done. Not a task, which is work someone is asked to do, and not a stream item.",
    decision: "FIX-3481 (epic FIX-3435); it needn't live somewhere else, FIX-3535",
    published: false,
    retires: [],
  },
  {
    term: "Goal",
    means:
      "What work is for. A task's goal is its whole brief, everything whoever takes it needs to know. A work item's goal is a sentence or two on what should be true at the end, written only by the person the item is for; anyone else, and any model, can only propose one. Not a goal check in `goals/`, which is an executable check of this repository's own.",
    decision: "FIX-3535 (epic FIX-3435)",
    published: false,
    retires: [],
  },
  {
    term: "Holder",
    means:
      "The person whose run has a work item now. Starting an item, or taking it over, makes you its holder and raises its `starts` number, and only a run with that number writes its progress. Not a task's hold, which is what a task waits on.",
    decision: "FIX-3535 (epic FIX-3435)",
    published: false,
    retires: [],
  },
  {
    term: "Orchestrator",
    means:
      "The run that takes one work item to its end for its holder. It may change its own item and the ones directly under it, and asks about any other. Not a coordinator, which is a worker that keeps a board of tasks.",
    decision: "Epic FIX-3435; its limit, FIX-3535",
    published: false,
    retires: [],
  },
  {
    term: "Milestone",
    means: "One step of a work item or of a workstream, named for what it achieves: an `act` block that does its work and a `judge` block that says what came of it. They run in key order. Not Linear's or GitHub's milestone.",
    decision: "FIX-3309 (epic FIX-3307 ER-9): milestone, not phase (the owner, 2026-12-16)",
    published: false,
    retires: [],
  },
  {
    term: "Verdict",
    means: "What a judge returns: a name the milestone's `verdicts` maps to where the work goes next (`next`, `done`, `end`, or another milestone), or the built-in `wait` and `ask`. `end` ends it not done. The same word as `goalSeekLoop`'s judge returns.",
    decision: "FIX-3309 (epic FIX-3307 ER-9); `end`, FIX-3315",
    published: false,
    retires: [],
  },
  {
    term: "Judge",
    means: "The block that reads a milestone's work, and the event that started the turn, and returns a verdict. A workstream is done only on a judge's verdict or the person's answer. The same word as `goalSeekLoop`'s.",
    decision: "FIX-3309 (epic FIX-3307 ER-9)",
    published: false,
    retires: [],
  },
  {
    term: "Session field",
    means:
      "A value on a worker session that only the server writes, declared in workforce's `sessionFields` slot: once, when the person's conversation opens (`written: \"open\"`), or again by each of the person's turns (`written: \"turn\"`).",
    decision: "FIX-2879 (epic FIX-2876 Q-C): the kit's config key becomes a keyed slot with a `written` mode",
    published: false,
    retires: [],
  },
  // FIX-2775 D3 coins it for the keys route's public names; FIX-2645 renames the MCP vocabulary to it and decides what it retires.
  { term: "Connector", means: "An outside service's tool server, offered to workers. A host offers one to its projects' runs, each user with their own key; a plugin brings one with `defineConnector`, each of its tools held to what the user lets it do.", decision: "FIX-2775 D3, a working name until FIX-2645; FIX-3509 for a plugin's", published: false, retires: [] },
  {
    term: "Project coordinator",
    means: "Cut: no session stands for a project. A worker in any conversation works in one through `setWorkProject`. New code and prose don't name it. Never a room or a talk session.",
    decision: "FIX-3312 amendment (2026-12-21) cut it; the retired words stay retired",
    published: false,
    retires: [
      {
        id: "room",
        check: "guard",
        // An English word too ("room to grow"): read in code and published pages only (FIX-2354 D1).
        reach: "meaning",
        re: /\b[Rr]ooms?\b|room-(?:lines|seq|answers|deliveries)|Room[A-Z]\w*|\broom[A-Z]\w*|\bROOM_\w*/g,
        say: "a coordinator's conversation",
      },
      { id: "talk-session", check: "guard", re: /talk[ _-]?sessions?|talk-?template|talkFor\b|\bTALK_\w+/gi, say: "a coordinator's conversation" },
    ],
  },
  {
    term: "Shift Coordinator",
    means: "The standard coordinator a user asks who works here, and asks to hire or fire (id `shift-coordinator`).",
    decision: "FIX-2244",
    published: true,
    retires: [
      {
        id: "shift-coordinator-names",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        pattern: /chief-of-staff|chiefOfStaff|ChiefOfStaff|CHIEF_OF_STAFF|chief_of_staff/,
        pathName: /chief-of-staff|ChiefOfStaff/,
      },
      {
        id: "shift-coordinator-cos",
        check: "sweep",
        files: CODE,
        // The short form in routes, test ids and names (`cos-panel`, `openCos`, `COS_FLOW`).
        // `Cost`, `COST`, `cosine` and `Math.cos` are other words.
        pattern: /(?<!Math\.)\bcos(?=[A-Z0-9_]|\b)|[a-z0-9]Cos(?=[A-Z_]|\b)|\bCOS(?=_|\b)|(?<=_)COS\b/,
        pathName: /(^|[/-])cos([-./]|$)/,
      },
      {
        id: "shift-coordinator-prose",
        check: "sweep",
        files: CODE_OR_PUBLISHED,
        pattern: /\b[Cc]hiefs? [Oo]f [Ss]taff\b|\bCoS\b/,
      },
    ],
  },

  // Views, kits and slots ---------------------------------------------------------------------
  // Epic FIX-2618's names, landed by FIX-2619 with its concept doc,
  // docs/internal/design/reading-writing-installing.md. Not published until the children that
  // build them ship (FIX-2623 views, FIX-2626 kits and slots).
  {
    term: "View",
    means: "The one hook that computes an answer for a screen (`defineView`, a flow's `views`): it has a scope (no session at user or org) and, for a list, keyed rows. It stores nothing, refuses writes and model calls, and each run records what it read, so its answer names the change topics a watcher listens to. Nothing about its dependencies is declared. A keyed view may answer for just the rows a change touches (a partial answer, `ctx.view.partial`), given the notice that woke its watcher (`ctx.view.changed`); one that says nothing answers whole.",
    decision: "Owner, 2026-11-10 (epic FIX-2618 O2, ER-1); FIX-2619; FIX-2623 D1 (dependencies recorded, not declared) and D2 (no model call); FIX-2625 D1 (partial answers, opt-in)",
    // "Read" retires as the hook's name, with FIX-2623's removal of `reads` (epic ER-9). "View"
    // is not retired in any other sense: `readTaskView` and "derived views" in prose stay.
    retires: [
      {
        // A flow's `reads`, removed (FIX-2623): the hook is a view. Identifiers only, never the
        // English word, so FIX-2551's live read, FIX-2624's direct read and "the line reads:" pass.
        id: "flow-reads",
        check: "sweep",
        files: CODE,
        pattern: /\bReadConfig\b|\bReadEntry\b|\brunRead\b|\bRunReadOptions\b|\btaskToolReads\b|\bhandleRunRead\b|\breads\s*:\s*(board|sessionBoard)\.|\bflow\([^)]*\)\.read\s*[<(]|\/reads\//,
      },
      {
        // A scope's `client.derived`, removed (FIX-2623): a computed value for a screen is a view.
        // Identifiers only, never the English word, so "derived from" and `derivedCtx` pass.
        id: "scope-derived",
        check: "sweep",
        files: CODE,
        pattern: /\bClientDataComputeFn\b|\bClientDataContext\b|\bclient\??\.derived\b|\bderived\s*:\s*\{/,
      },
    ],
  },
  {
    term: "Mixin",
    means: "A named unit a block lists in `uses` (`defineMixin`, from `@flow-state-dev/core`), which merges its tools, context, resources, state, fns and hook fills into that block; its fns are read at `ctx.fns.<name>`. Configured with `.with()`. Our mixins refuse key collisions and trace every fill, so the classic mixin problems (silent collisions, unclear origin) do not apply.",
    decision: "Owner, 2026-12-15 (FIX-3256): capabilities renamed to mixins, `ctx.cap` to `ctx.fns`, so Capability is free for the product level",
    retires: [
      {
        // "Capability" in this sense only: the framework unit's old names. Identifiers, never the
        // English word, so the product-level Capability, a store adapter's capability slots,
        // `GET /capabilities` and `PushCapability` pass.
        id: "capability-unit",
        check: "sweep",
        files: CODE,
        pattern: /\bdefineCapability\b|\bctx\.cap\b|\b(Defined|Configured)Capability\b|\bCapabilityRef\b/,
      },
    ],
  },
  {
    term: "Capability",
    means: "TBD by Jake — product-level meaning.",
    decision: "Owner, 2026-12-15 (FIX-3256): the word is kept for the product level; its meaning is not yet written",
    // Placeholder: do not invent the product meaning. The framework unit it once named is a Mixin.
    retires: [],
  },
  {
    term: "Hook",
    means: "A named point, placed in a flow as a block (`h.block`, or `h.handler()` for a placement that decides). It declares the value it is raised with and, when its fills answer, the value they return (`outputSchema`). The block that places it fills it from its `hooks` config and the mixins in its `uses`, then kits fill it; each fill runs as a traced child of the hook block. A block on a hook is a *fill*, and a tap only on a hook with no `outputSchema`. A hook is not a React hook, a view, a kit's `onStarted`, or the request-end list's type.",
    decision: "Owner, 2026-12-07 (epic FIX-3130 D4, ER-1 to ER-3); FIX-3133 D1, D2; owner, 2026-12-11 (FIX-3196 D1 to D3, O1, O2)",
    // The observers it replaces retire in the PRs that delete them.
    retires: [
      {
        // The second set of placement verbs and the handler raise path, removed (FIX-3196): a hook is
        // placed as a block. Identifiers and call shapes only, so the English verb "declares" and a
        // React hook pass. A refusal names them with the marker.
        id: "hook-declarations",
        check: "sweep",
        files: CODE,
        pattern: /\bHookDeclarationOptions\b|\bHookRescue\b|\bHookDeclarationInput\b|\bdeclaredHooks\b|\btoHookDeclaration\b|\bboundHook\b|\braiseHook\b|\bctx\.hook\b|\bdeclares\s*:\s*\[|\)\s*\.hook\(|^\s*\.hook\(/,
      },
      {
        // The request lifecycle observers and the generator's completion meta, removed (FIX-3133): the
        // lifecycle points are hooks. Identifiers only, never the English words, so a kit's `onStarted`
        // and a component's `onFinished` prop pass.
        id: "lifecycle-observers",
        check: "sweep",
        files: CODE,
        pattern: /\bGeneratorCompletedMeta\b|\brunObserverSafely\b|\brequest\??\.on(Started|Completed|Errored|Finished)\b|\brequest\??\s*:\s*\{\s*on(Started|Completed|Errored|Finished)\s*:/,
      },
      {
        id: "tool-observers",
        check: "sweep",
        files: CODE,
        // FIX-3133: tool observers and the engine's internal execution seams are deleted, not aliased. Only
        // code is swept: published pages change at release. A refusal names them with the marker.
        pattern: /\b(onToolStarted|onToolCompleted|onToolErrored|ToolLifecycleEvent|HookHandler|InternalExecutionSeams|internalSeams|NOOP_INTERNAL_EXECUTION_SEAMS)\b/,
      },
    ],
  },
  {
    term: "Kit",
    means: "FSD's own installable unit above a flow: a config, the kits it requires, slots other kits, the app and files fill, and an install that returns flows (which carry the resources, views and mixins). A kit owns no folder: a slot names the files that fill it, read from every folder the app names as a scope. Screens use a kit through its package's ordinary exports; a kit has no client half.",
    decision: "Owner, 2026-11-10 (epic FIX-2618 O1, O5); FIX-2619; FIX-2626 D1 (no kit client runtime); FIX-3166 ER-8, FIX-3172 (no folder a kit owns)",
    // Never a session factory (that entry). A third-party ecosystem stays a non-goal (docs/objectives.md).
    retires: [],
  },
  {
    term: "Plugin",
    means: "A folder that fills an app's slots: a `package.json` with a `flowState` key, convention folders such as `workforce/`, and an optional bundled `kit/`. Added with `add`, which shows the tree and enables that exact tree. Not a kit; it may carry one.",
    decision: "Owner, 2026-12-10 (epic FIX-3166 ER-6, ER-8); FIX-3173; FIX-3337 D1 (package.json is the one manifest)",
    // Retires no word: kit and plugin are two nouns (FIX-2837, renaming kits to plugins, stays canceled).
    retires: [],
  },
  {
    term: "Slot",
    means: "A typed, named place in a kit that only its owning kit declares, with a schema and a merge policy, and other kits fill at install. The same idea as a block's slot (`ToolsSlot`, `UsesSlot`, the context slot), one level up.",
    decision: "Owner, 2026-11-10 (epic FIX-2618 O1, ER-5); FIX-2619",
    retires: [],
  },
  {
    term: "Instruction slot",
    means: "A named place a worker's `WORKER.md` declares (`instructionSlots:`, name to a one-line title) where kits and plugins add lines of at most 250 characters, each shown to the worker after its own instructions under the slot's title with who gave it. Filled through workforce's `instructionFills` slot, or a plugin's `<worker folder>/slots/<slot>.md`. Not a kit slot: the worker declares it, as a kit declares its own.",
    decision: "Owner, 2026-12-18 (FIX-3329)",
    retires: [],
  },
  {
    term: "Harness",
    means: "A coding agent a run drives as a block (Claude Code, Codex, Cursor): handed a prompt, it runs its own loop in a working folder and returns a run handle. As a value (`Harness`, from `@flow-state-dev/core/harness`) it is what fills the harness kit's `harnesses` slot: `{ id, label?, agent, readiness, pass, usage?, models?, defaultModel? }`. A coder names the one it runs by `id`, in its `harness:` line; a coder may leave it out only when the app fills exactly one. Its `defaultModel` is the model a task naming none freezes at its first claim.",
    decision: "Owner, 2026-11-11 (epic FIX-2618 O1, the harness shape); FIX-2627; FIX-3351 D2 (the coder names it)",
    retires: [],
  },
  {
    term: "Harness access",
    means: "How far one harness run reaches: `read-only` (read the working folder, and nothing that writes, runs a changing command or reaches the network), `contained` (read and write inside the working folder through the file tool and the shell, and write nothing outside it; not a secrets boundary) or `full` (wherever the harness's process reaches). Core's `HarnessAccess`, set on the place (a workspace host's `access`, or one place's request), fed through the `access` feed beside `cwd` and `resume`, never on the run input. Unset is no level: the harness runs its own options, unchanged. A run only narrows its place: core's `narrowestAccess` composes the place's level with a harness value's own `access` and a turn's ask, and an ask of `full` narrows nothing, so only the place names `full`. A harness lists the levels it holds with its vendor's own limit in `enforcesAccess` on its block; a host runs no harness under a level it doesn't list. The harness manager asks `read-only` on the turn that answers a user on a task whose pull request merged or closed, and under `contained` makes the turn's commit itself, since the git directory is outside the place. Not \"mode\": a coding run's Mode is another term.",
    decision: "FIX-2900 (one read-only vocabulary, also for FIX-2878's plan runs and FIX-2599); FIX-2997 (the level is the place's, three levels, a run only narrows it)",
    // Code and goals only: the published pages that still name the old declaration are rewritten at release.
    retires: [
      {
        id: "enforces-read-only",
        check: "sweep",
        files: new RegExp(`${CODE.source}|^goals\\/.*\\.(mts|ts)$`),
        pattern: /\benforcesReadOnly\b/,
      },
    ],
  },
  {
    term: "Mode",
    means: "A name for how a coding run is told what to do and when it counts as done (`ModeSpec`: `name`, `instructions`, `doneWhen`). A harness manager runs one; a run's key, branch and checkout end in its name. A coding task names the mode it runs (`mode`, one the app registered, the app's `defaultMode` when it names none), checked at filing. Not a stage of a task on a board.",
    decision: "Owner, 2026-11-23 (FIX-2877 D1): the public word is mode, never phase, which stays unused (a workstream's step is a milestone, FIX-3307 ER-9); FIX-2878 (a task names its mode)",
    // Code and goals only: the published pages and READMEs that still name the old type are rewritten at
    // release (`/release-docs`), and a changeset names the old names to say what replaced them.
    retires: [
      {
        id: "phase-spec",
        check: "sweep",
        files: new RegExp(`${CODE.source}|^goals\\/.*\\.(mts|ts)$`),
        pattern: /\b(PhaseSpec|PhaseDoneVerdict|PhaseRunContext|codingPhase)\b/,
      },
    ],
  },
  {
    term: "Run settings",
    means: "What a coding task's run runs with: its coder's `harness`, the task's `model` (else the harness's `defaultModel`), whether it plans, its review and its mode, frozen on the run record at the task's first claim. A task carries only `mode`, `issue`, `pullRequest` (an open pull request to work on), `workIn` (its own worktree or the current branch), `landOn` (a new pull request or a local branch) and `model`: a filer sets the model, checked against the coder's list at filing, and a `harness` or `plan` on a task is refused by name. A model is an id, or an id with params (an effort), and other params are another model. A run plans when its harness is a plan harness, one whose own Harness access is `read-only` (`claudeCodeHarness({ plan: true })`); a plan run that wrote in its own checkout is not done.",
    decision: "FIX-3351 D2 (the coder settles the agent, the filer writes the model), over epic FIX-2876 ER-2, ER-10; ER-9; FIX-2878",
    // Code only: the published pages and READMEs that still name them are rewritten at release (`/release-docs`).
    retires: [
      {
        id: "coder-lock",
        check: "sweep",
        files: CODE,
        pattern: /\b(harness_locked|WorkerLock|harnessLock)\b/,
      },
    ],
  },
  {
    term: "Preferred coder",
    means: "The coder a teammate hands a coding task to when the user names none (`preferredCoder`, a coder's worker id, in the teammate's settings). Advice the teammate is told, never enforced; its delegate list is what the board enforces. One off that list counts as none.",
    decision: "Owner, 2026-12-22 (FIX-3351 D3): replaces *Code with*, a per-conversation pick of the coding agent",
    retires: [
      {
        id: "code-with",
        check: "sweep",
        files: CODE,
        pattern: /\b(codeWith\w*|CodeWith\w*|CODE_WITH_FIELD|defaultHarness)\b/,
      },
    ],
  },
  {
    term: "Starter",
    means: "An app on FSD that ships as a template to start your own from: Workstation. Its screen reads and writes the server through `src/app/`, one file per job, whose `index.ts` exports `AppProvider` and `useApp`; its root component is `src/components/App.tsx`.",
    decision: "Owner, 2026-11-17 (FIX-2755): the labs ship as app starters; the module is `src/app/` and its hook `useApp`, not `data`",
    // A starter's own names say app, not lab. Persisted names (the `lab-pins` and
    // `lab-dismissals` refs, the `lab-context` flow) are wire names, not identifiers, and stay.
    retires: [
      {
        id: "starter-lab-names",
        check: "sweep",
        files: /^packages\/workstation\/.*\.(ts|tsx|mts)$/,
        pattern: /\b\w*Lab(?:[A-Z]\w*)?\b|\blab[A-Z]\w*\b/,
      },
    ],
  },
  {
    term: "Live read",
    means: "`client.live`: keep a screen current on change notices. It filters the notices a screen hears, merges them, runs one read at a time with at most one waiting, reports a value only when it changed, and retries a failed read on its own. Every watch in the framework and its apps is one; a view's hook builds on it.",
    decision: "Owner, 2026-11-11 (FIX-2551 D1, epic FIX-2618 ER-7)",
    // Not published until the release that ships `client.live`. Nothing is retired: `subscribe`
    // stays the lower-level call a live read rides, and "coalesced read" was never a public name.
    retires: [],
  },
  {
    term: "Direct read",
    means: "Reading a user or org resource, or a collection's entries, by its scope and key, with no session: `client.resource(def)`. The caller is resolved through the sign-in of the flow that declares the resource, and the answer is the resource's client projection and its version. No block runs.",
    decision: "Owner, 2026-11-11 (epic FIX-2618 O3, ER-3; FIX-2624)",
    retires: [
      {
        id: "own-session-helpers",
        check: "sweep",
        // FIX-2624: a session found or made only to read is gone from the apps and labs. Scoped to
        // them: the engine's and orchestration's `ownSession` options mean a run's own session.
        files: /^(apps|labs|examples)\/.*\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/,
        pattern: /\b(ownSessions?|labSessions?|readerSessionId|withReaderSessions|openReaderSession)\b/,
      },
    ],
  },
  {
    term: "Default write flow",
    means: "The framework's flow that writes a user or org resource, or sets and deletes a collection's entries, marked `runBy: \"default\"`: it checks the schema, the owner and the resource's `canWrite`, and writes at the version the client read, in a write session the server keeps for that writer.",
    decision: "Owner, 2026-11-11 (epic FIX-2618 O3, ER-4; FIX-2624)",
    retires: [],
  },

  // The app kit -------------------------------------------------------------------------------
  // Epic FIX-3165's names. Not published until the children that build them ship (FIX-3176 the
  // folder, FIX-3178 UI slots). Kit and Plugin are FIX-3166's. `.fsdev/` is retired by FIX-3177,
  // which removed its last writer (epic ER-4): packages/core/test/flow-state-spelling.test.ts holds
  // it out of package source, and the Old layout entry below says what a host does with it.
  {
    term: "App kit",
    means: "The base every FSD app starts from, `@flow-state-dev/app`: it reads the app's `.flow-state/` folder (settings scopes, data, keys), builds and loads UI slot fills, gives each plugin a settings page, and runs the one app host and restart parent that fsdev and Workstation call. Not a kit: an app's settings are its own kit's `config`.",
    decision: "Owner, 2026-12-10 (epic FIX-3165 D2, D5)",
    published: false,
    retires: [],
  },
  {
    term: "Working root",
    means: "The directory an app is opened on (`workingRoot`): its `.flow-state/` folder is the folder settings scope, and its data and keys sit under it.",
    decision: "Owner, 2026-12-10 (epic FIX-3165, the contract FIX-3169 and FIX-3166 build against)",
    published: false,
    retires: [],
  },
  {
    term: ".flow-state folder",
    means: "An app's one folder, `.flow-state/`, in the working root and in the user's home: `settings.json` is committed, while `data/<app>/` (an app's data root, `dataDir`) and `.env` (its keys) stay out of git. Its names are spelled only in `@flow-state-dev/core/flow-state-dir`, `resolveScopes` and `dataDir`.",
    decision: "Owner, 2026-12-10 (epic FIX-3165 ER-1, ER-2, ER-3)",
    published: false,
    retires: [],
  },
  {
    term: "Settings scope",
    means: "Where a setting or key is read from (`SettingsScope`): `user` (`~/.flow-state/`, the personal layer, or for settings the principal's directory on a multi-principal host, D8) or `folder` (the working root's `.flow-state/`, the install), read user first with the folder winning. Keys are per install: only the `folder` scope holds them, and no user scope is read for keys on any host. Not a state scope. Folder trust is not a settings scope: it lives with the host's OS user.",
    decision: "Owner, 2026-12-10 (epic FIX-3165 ER-7, D5); keys per install, owner, 2026-12-13",
    published: false,
    retires: [],
  },
  {
    term: "UI slot",
    means: "A keyed kit slot whose fills are pieces of an app's screen: each fill's entry is built with `HOST_LIBRARIES` left out, listed through a view, and drawn by `UiSlot`, which draws a failing fill's error in place. Item renderers are one. Not a new slot kind, and no kit client runtime.",
    decision: "Owner, 2026-12-10 (epic FIX-3165 D4, ER-6)",
    published: false,
    retires: [],
  },
  {
    term: "Folder trust",
    means: "The host OS user's record that a working root's `.flow-state/` may set keys, run commands and load code (`~/.flow-state/trust.json`, keyed by the folder's real path, beside the plugin enables). It also binds the folder's `trustedOnly` values as confirmed at the grant: a later change to one applies only once trust is granted again. Granted only by `init`, after the operator confirms or with `--trust`; nothing else records it. Until then only the folder's `settings.json` is read. Not a settings scope.",
    decision: "Owner, 2026-12-10 (epic FIX-3165 A1; FIX-3176 D1)",
    published: false,
    retires: [],
  },
  {
    term: "Old layout",
    means: "The paths, relative to a working root, that `.flow-state/` replaced: `.fsdev/` for every app (`OLD_LAYOUT` in `@flow-state-dev/core/flow-state-dir`), plus an app's own, named by `createAppCli`'s `oldLayout`. A folder holding one is refused by name at `init`, `start` and `doctor` (and `.fsdev/` wherever a host starts, a coding run's checkout included); nothing reads, writes or moves them.",
    decision: "Epic FIX-3165 ER-4; FIX-3177, with FIX-3151",
    published: false,
    retires: [],
  },

  // Execution tiers ---------------------------------------------------------------------------
  {
    term: "Side chain",
    means: "Work that runs alongside the turn (`sideChain`, `side-chain`). `background` is the umbrella over all three tiers.",
    decision: "FIX-766",
    retires: [
      {
        id: "side-chain-names",
        check: "side-chain",
        // Refused in any position. A closed list: a name is here when it named the tier AND lived in framework source.
        names: [
          // The three DSL verbs distinctive enough to ban in any position.
          "workIf",
          "waitForWork",
          "forEachBackground",
          // The request-scoped pool: published `core` and `engine` surface.
          "RequestWorkPool",
          "RequestWorkPoolResult",
          "RequestWorkPoolDrainOptions",
          "RequestWorkPoolDrainAllOptions",
          "RequestWorkPoolDrainToQuiescenceOptions",
          "RequestWorkPoolImpl",
          "RequestWorkTaskMeta",
          "getRequestWorkPool",
          "createRequestWorkPool",
          "drainRequestWorkPool",
          "_requestWorkPool",
          "requestWorkPool",
          // The tier-2 abort signal: a top-level `core` export.
          "composeBackgroundSignal",
          "_requestBackgroundSignal",
          "withBackgroundSignal",
          // The test harness: published `testing` surface.
          "WorkTrace",
          // The flow-level config the rename deleted, listed so it cannot return under its old name.
          "WorkConfig",
          // Internal types that named the tier.
          "SequencerWorkTask",
          "WaitForWorkOptions",
          "BackgroundCallShape",
          "WorkOptions",
          "WorkResult",
          "RunBackgroundResult",
          // Internal helpers and constants that named the tier.
          "dispatchWorkTask",
          "buildWorkTraces",
          "runBackground",
          "backgroundTaskCtx",
          "backgroundSignalOverride",
          "backgroundController",
          "DEFAULT_BACKGROUND_CONCURRENCY",
          // DevTool.
          "BackgroundBadge",
        ],
      },
      // The DSL verb, refused only where it is called or declared as a method: `{ work: string }` is a word.
      { id: "side-chain-verb", check: "side-chain", position: "called", names: ["work"] },
      // Contract fields, refused only where a contract package declares them.
      { id: "side-chain-contract-fields", check: "side-chain", position: "contract-field", names: ["workGroupId", "backgroundTasks", "workResults"] },
      // Op literals that become block-path segments or default block names, which key the replay log.
      { id: "side-chain-path-ops", check: "side-chain", position: "path-op", names: ["work", "workIf", "forEachBackground"] },
      // The tier as a string-literal union member or value (`phase: "work"`, `FlowErrorScope`).
      { id: "side-chain-tier-value", check: "side-chain", position: "tier-value", names: ["work"] },
    ],
  },

  // Routines ----------------------------------------------------------------------------------
  {
    term: "Routine",
    means: "A standing instruction that fires on its own as its owner, with exactly one trigger: a clock (recurring work) or an event (a subscription, pushed, polled or published).",
    decision: "Owner, 2026-11-08; FIX-2471 D12; FIX-2614",
    // FIX-2614 renamed the shipped surface: the four routine verbs and the routines mixin replace the schedule
    // actions and the subscription tools, with no aliases. "Schedule" and "subscription" stay, as the words
    // for a clock trigger's stored resource and an event trigger's.
    retires: [
      { name: "subscriptionTools" },
      { name: "SUBSCRIPTION_TOOLS" },
      { name: "saveSchedule" },
      { name: "listSchedules" },
      { name: "deleteSchedule" },
      { name: "LIST_SCHEDULES_ACTION" },
      { name: "listedScheduleSchema" },
      { name: "ListedSchedule" },
      { name: "ScheduledWorkOptions" },
      {
        id: "recurring-work-prose",
        check: "sweep",
        reach: "meaning",
        files: CODE_OR_PUBLISHED,
        // The user-facing names a routine replaces: "recurring work" for a clock routine, and the
        // "Scheduled work" screen that listed only those.
        pattern: /\brecurring work\b|\bscheduled work\b/i,
      },
    ],
  },
  {
    term: "Topic",
    means:
      "A declared name an internal event is published on (`deploy.finished`), with its kinds, its data's schema and a description. A session publishes on one with `publishEvent`, and a routine follows one on the thread `internal:<topic>`; a topic or kind nobody declared is refused at both.",
    decision: "FIX-2630 D1",
    retires: [],
  },
  {
    term: "Compact",
    means:
      "Fold every settled turn of a conversation into its history summary now, rather than when a trigger is due: core's `historySummary(...).compact`, optionally with `instructions` for the summarize block. It moves the mark the model reads from and deletes no stored item. The turn trigger, the token budget (`foldAt`) and a compact all write through the one fold; `answering(answer)` compacts once when the answer's first model call overflows the model's window. Conversation compaction, not orchestration's `flowPolicy.compact` over a task ledger.",
    decision: "FIX-2174 (D3: compact on request; one fold, three triggers)",
    retires: [],
  },

  // The apps ------------------------------------------------------------------------------------
  {
    term: "Workstation",
    means:
      "Flow State's first app, in full Flow State Workstation: a team of teammates you talk to, each in one long conversation (`@flow-state-dev/workstation`, `packages/workstation`). The command that starts it is `flow-state`. Its settings, data folder and variables are `workstation`. A teammate is one of its workers, never the app.",
    decision: "Owner, 2026-12-15: the app is Flow State and its first app Flow State Workstation; \"teammates\" stays where it means the agents",
    retires: [
      {
        id: "teammates-app-names",
        check: "sweep",
        files: APP_NAME_FILES,
        // The app's old package, command, folder and variables. A stored id (`teammates.<worker>`, `teams/teammates`,
        // `teammates:plugin-draft`) and the word for the agents aren't the app's name.
        pattern: /@flow-state-dev\/teammates\b|(?<!SUPER_APP_|\w)TEAMMATES_[A-Z]|SUPER_APP_TEAMMATES_|(?:packages|labs)\/teammates\b|apps\/teammates-desktop|goals\/teammates-|\bteammates (?:init|start|serve|doctor|hash-password)\b|\bTeammates(?:App|Desktop|Folder|Provider)\b/,
      },
    ],
  },
  {
    term: "Testbed",
    means:
      "The internal app that hosts the framework's other subsystems for testing (`apps/testbed`): a support desk in Flow State mode, and one address for each coding harness. Not shipped.",
    decision: "Owner, 2026-12-15",
    retires: [
      { id: "kitchen-sink-app", check: "sweep", files: APP_NAME_FILES, pattern: /\b(?:apps|goals)\/kitchen-sink|@flow-state-dev\/kitchen-sink\b|\bKITCHEN_SINK|\bKitchen Sink\b|\bKitchenSink\b/ },
    ],
  },
  {
    term: "Sidebar, section and page (Workstation)",
    means:
      "A sidebar is a whole list panel picked on Workstation's left rail: the default one (the team) or a plugin's own, a fill of `workstation.slots.sidebars`. A page is a plugin's screen in the main area, where a conversation is, a fill of `workstation.slots.pages`. Each has a tab on the left rail; a sidebar that `opens` a page shares one with it. A content tab is a plugin's screen beside one teammate's conversation, in the main area, a fill of `workstation.slots.contentTabs`; the conversation is always one of the tabs. A section is a part of the default sidebar under its own header and fold, a fill of `workstation.slots.sections`, with its items in `workstation.slots.sectionItems`. A result section is a plugin's part of a task's sheet, under what its run came back with, a fill of `workstation.slots.resultSections`: never plain *section*. The tab is the button that picks a sidebar or a page, never the thing itself; the right panel's tabs are its own.",
    decision: "Owner, 2026-12-16 (FIX-3272 D2): the unreleased `tabs` and `tabItems` slots renamed, no alias. Page added by FIX-3345, content tab by FIX-3278, result section by FIX-3461",
    retires: [{ name: "tabItems" }, { name: "BUILT_IN_TABS" }, { name: "TeammatesTabProps" }],
  },
];

// ---------------------------------------------------------------------------------------------
// 2. The exemptions
// ---------------------------------------------------------------------------------------------

/** The projects surface, where "member" is a project's: its package, the Workforce modules that run a project's work, their tests, the Projects page and figure, and the revamp's Projects page with its sheets. */
const PROJECT_MODULES = /^packages\/projects\/|^packages\/workforce\/src\/project-work\/|^packages\/workforce\/test\/projects?[\w-]*\.test\.ts$|^apps\/docs\/docs\/workforce\/(?:projects\.md|project-overview\.svg)$|^(?:docs\/contributing\/docs-revamp\/pages|apps\/docs\/docs)\/catalog\/workforce\/(?:projects(?:\.facts|\.record)?\.md|figures\/a-shared-project\.svg)$/;

/**
 * Every place a retired word is kept on purpose. Each names the retirements it keeps and why.
 *
 * The shape follows the check that matches those retirements:
 *
 * - **sweep** (`rules`): a hit is kept when its file matches `path` and, if given, its line matches `line`.
 * - **guard** (`id`, `terms`): `strip` removes the token, never the line, so a second retired word on the
 *   line still counts. `where` narrows it to the files it covers. One that strips nothing fails the run.
 *   They apply in order.
 * - **side-chain** (`rules`, `files`): the tests whose subject is the retired spelling, closed by assertion.
 * - **tree** (`rules`, `id`): a `path` keeps a file's `…Row` names (a store adapter, a UI list); the
 *   quote rule strips a released message's text (`quotes`) on the `pages` it names, never the line.
 */
const EXEMPTIONS = [
  // ---- sweep ----
  {
    path: /^packages\/harness-manager\/README\.md$/,
    line: /^### Upgrading from `messageDoor`$|^Before `harnessSessionDoor`, a manager's `messageDoor` \(and `harnessMessageDoor`\) kept/,
    rules: ["message-door"],
    why: "FIX-2246: the README's upgrade note, which says the door is gone and how its kept lines become steers; a page can't carry the marker",
  },
  {
    path: /^packages\/github\/src\/normalize\.ts$/,
    line: /^const (PR|ISSUE)_ACTIONS = new Set\(\[/,
    rules: ["reopened-shape"],
    why: "FIX-2535: GitHub's own `reopened` webhook action, which normalize matches by name; not the task entry's reopened shape",
  },
  {
    path: /^packages\/github\/src\/poll\.ts$/,
    line: /^const TIMELINE_ACTIONS = new Set\(\[/,
    rules: ["reopened-shape"],
    why: "FIX-2536: GitHub's own `reopened` timeline event, which the poll rebuilds by name; not a task's reopened shape",
  },
  {
    path: /^packages\/orchestration\/README\.md$/,
    line: /^`reopened: true` reads unmarked; while it is still open/,
    rules: ["reopened-shape"],
    why: "FIX-2246: the README's upgrade note for the reopened shape the read boundary still maps; a page can't carry the marker",
  },
  {
    path: /^goals\//,
    line: /^\| \d{4}-\d{2}-\d{2} \|/,
    rules: ["human-reasons"],
    why: "FIX-2151: a goal's dated verdict row records a past run under the reasons it ran with: history",
  },
  {
    path: /^packages\/workstation\/(?:src|test)\/|^packages\/workstation\/workforce\/teams\/teammates\/workers\/chief-of-staff\/WORKER\.md$/,
    line: /\bteammates\.chief-of-staff\b|^\(file path\)$/,
    rules: ["shift-coordinator-names"],
    why: "FIX-2354: the Workstation lab's Chief of Staff keeps its stored worker id `teammates.chief-of-staff` (its folder and roster key): stored worker id — renaming strands persisted conversations",
  },
  {
    path: /^packages\/workstation\/workforce\/teams\/teammates\/workers\/chief-of-staff\/WORKER\.md$/,
    line: /^name: Chief of Staff$/,
    rules: ["shift-coordinator-prose"],
    why: "the Workstation lab's own worker is called Chief of Staff; the Shift Coordinator decision (FIX-2244) retires that name for Shift Manager's coordinator, not for this lab",
  },
  {
    // The Harness runs and Workforce reference pages quote names and messages the code still spells with ask.
    path: /^(?:docs\/contributing\/docs-revamp\/pages|apps\/docs\/docs)\/reference\/(?:harness-runs|workforce)(?:\.facts)?\.md$/,
    line: /\brun\.askMarkerPath\b|Asks are read from worker sessions|it wasn't set at hire to change its own/,
    rules: ["ask-symbol-in-docs"],
    why: "FIX-2699: Reference pages quoting the harness manager's `run.askMarkerPath` field and two workforce error messages verbatim; the pages must name what the code returns",
  },
  {
    // The Messaging record quotes Shift Manager's own line text for a send that asks for a reply.
    path: /^(?:docs\/contributing\/docs-revamp\/pages|apps\/docs\/docs)\/catalog\/workforce\/messaging\.record\.md$/,
    line: /"Asked <id>"/,
    rules: ["ask-symbol-in-docs"],
    why: "FIX-2703: a pass-5 fact check quoting Shift Manager's UI string \"Asked <id>\" verbatim; the rule's backtick pattern spans the prose between two code spans",
  },
  {
    // The UI components reference quotes the registry's own button and header text.
    path: /^(?:docs\/contributing\/docs-revamp\/pages|apps\/docs\/docs)\/reference\/ui-components(?:\.facts)?\.md$/,
    line: /Ask for changes|"Asking ada…", "Asked ada"/,
    rules: ["ask-symbol-in-docs"],
    why: "FIX-2699: ReviewHold's \"Ask for changes\" button and the workforce lines' \"Asking ada…\" / \"Asked ada\" headers, quoted as the registry renders them (packages/ui/registry/components/review-hold.tsx:410); the rule's backtick pattern spans the prose between two code spans",
  },
  {
    // The docs-revamp pages that describe the Workstation lab name its worker as the lab does.
    path: /^(?:docs\/contributing\/docs-revamp\/pages|apps\/docs\/docs)\/(?:start\/(?:run-a-starter|what-flow-state-is)|catalog\/starters\/(?:teammates|workstation)|catalog\/workforce\/messaging)(?:\.facts|\.record)?\.md$|^apps\/docs\/docs\/(?:start\/figures\/what-just-started|catalog\/workforce\/figures\/messaging-two-ways)\.svg$/,
    rules: ["shift-coordinator-names", "shift-coordinator-prose"],
    why: "FIX-2696: pages about the Workstation lab, and the Messaging page whose example is that lab, name its Chief of Staff worker and its `teammates.chief-of-staff` id as the lab ships them; FIX-2244 retires the name for Shift Manager's coordinator, not for this lab",
  },
  {
    path: /^apps\/docs\/docs\/reference\/upgrading\/\d{4}-\d{2}-\d{2}\.md$/,
    rules: ["board-partition-names", "ask-symbol-in-docs"],
    why: "a release's Upgrading page: it names each removed export beside what replaces it (docs/contributing/release-docs.md, The Upgrading page)",
  },
  {
    path: /^\.changeset\/one-conversation-model\.md$/,
    releaseNote: true,
    rules: ["buildItemRenderStream", "ItemRenderSegment", "BuildItemRenderStreamOptions"],
    why: "FIX-2848: the release note that tells consumers which renamed React exports to replace",
  },
  {
    path: /^\.changeset\/boards-kept-per-session\.md$/,
    releaseNote: true,
    rules: ["board-partition-names"],
    why: "FIX-2946: the release note that tells consumers which partition exports are gone",
  },
  {
    // Reviews of the published Task collections page name the partition exports it described; the
    // page itself is rewritten at release.
    path: /^docs\/contributing\/docs-revamp\/pages\/reference\/task-collections\.(facts|record)\.md$/,
    rules: ["board-partition-names"],
    why: "FIX-2946: the Task collections page's fact sheet and record, written while the page named partitions",
  },
  {
    path: /^\.changeset\/user-suspension-reasons\.md$/,
    releaseNote: true,
    rules: ["human-reasons"],
    why: "FIX-2151: the release note that tells consumers which old reasons to replace",
  },
  {
    path: /^\.changeset\/(retired-names-(contracts|react)|no-compat-engine)\.md$/,
    releaseNote: true,
    rules: ["human-reasons"],
    why: "FIX-2454: the release notes that say a new human_* reason throws and a stored one reads as a user's",
  },
  {
    path: /^packages\/(engine|react)\/test\/retired-suspension-reasons\.test\.tsx?$/,
    rules: ["human-reasons"],
    why: "FIX-2454: the tests that a stored human_* stop reads as a user's and a new one throws: they name the old reasons to probe them",
  },
  {
    path: /^goals\//,
    line: /^\| \d{4}-\d{2}-\d{2} \|/,
    rules: ["seat-mailbox-goal-names"],
    why: "a goal's verdict log: a dated run keeps the goal names it ran under",
  },
  {
    path: /^goals\/(README\.md|coordinators\/every-coordinator-is-a-worker-file\/(goal\.md|run\.mts))$/,
    // Exact retired goals only: a live goal cited under an old name on these files stays open.
    line: /(mailbox-boards\/it-hands-a-task-to-a-fresh-hire|workforce-seats\/two-seats-run-their-own-configuration|workforce-mailboxes\/a-pre-rename-lab-is-refused-by-name)\b/,
    rules: ["seat-mailbox-goal-names"],
    why: "a goal retired before FIX-2248, named under the folder it lived in",
  },
  {
    path: /^packages\/engine\/src\/stores\/testing\/request-store-conformance\.ts$/,
    line: /const requestId = "req_fence_(legacy_)?handed_off";$/,
    rules: ["handoff-symbol"],
    why: "a same-owner hand-off of a running request: work already under way changing hands",
  },
  {
    path: /^goals\//,
    line: /^\| \d{4}-\d{2}-\d{2} \||no longer posts its answer with a `post-to-mailbox` tool|`post-to-mailbox`, which went with mailboxes/,
    rules: ["post-to-mailbox"],
    why: "WR-7: a goal's dated verdict row, or a line saying the tool was removed: history",
  },
  {
    path: /^apps\/docs\/docs\/(shift-manager\/|glossary\.md$|glossary\/|catalog\/starters\/shift-manager\.md$|reference\/glossary\.md$)/,
    line: /Shift Manager|AskCard|Inbox|approval|question|suspended|\bAsks?\b \|/i,
    rules: ["ask-prose", "ask-symbol", "ask-symbol-in-docs", "ask-mark"],
    why: "Shift Manager's Ask: an approval or question to a person",
  },
  {
    path: /^apps\/docs\/docs\/workforce\/shift-coordinator\.md$/,
    // The approval ask's own lines, and only those: any other ask word on the page stays open.
    line: /^(?!.*\bparkOnAsk\b).*(as `askFire` does|wrap it with an ask|The ask outlives a restart|the ask above refuses)/,
    rules: ["ask-prose", "ask-symbol", "ask-symbol-in-docs", "ask-mark"],
    why: "the Shift Coordinator's approval ask: a question to a person",
  },
  {
    path: /^apps\/docs\/docs\/workforce\/shift-coordinator\.md$/,
    // FIX-1872's exact sentence, and only on a line naming `handOff` once: a stale mention beside it stays open.
    line: /^(?!.*`handOff`.*`handOff`).*A file that still names `handOff` is refused\b/,
    rules: ["handoff-symbol-in-docs", "handoff-prose"],
    why: "WR-25b: FIX-1872's sentence that a worker file still naming handOff is refused; a page can't carry the marker",
  },
  {
    path: /^packages\/orchestration\/(src\/inbox\/|test\/inbox(-truth-control)?\.test\.ts$)/,
    rules: ["ask-prose", "ask-symbol", "ask-symbol-in-docs", "ask-mark"],
    why: "the Inbox read (FIX-2133): a question's `ask`, what it asks the user, as its `TaskHold` names it",
  },
  {
    path: /^packages\/orchestration\/(src\/tasks\/(schema\/hold|collection\/holds)\.ts|test\/(collection\/(questions|waiting-on-user)|skills\/questions-tools)\.test\.ts)$/,
    rules: ["ask-prose", "ask-symbol", "ask-symbol-in-docs", "ask-mark"],
    why: "a task's questions (FIX-2133): a question's `ask`, a question to the user, and the collection's `ask` that opens one midway, as its `TaskHold` names them",
  },
  {
    path: /^(packages\/orchestration\/(src|test)\/|packages\/integration-tests\/src\/scenarios\/|packages\/workforce\/src\/conversation-board\/board\.ts$|apps\/docs\/docs\/orchestration\/task-board\.md$)/,
    // The question's names only: a question to the user, opened at filing or midway. Any other ask word on these lines' files stays open.
    line: /\b(askMidway|MidwayAsk|AskDeclineReason|QuestionInit|askProblem|assertAskable|askOf|askOptions)\b|\b(hold|ledger|board|collection|ref)\??\.ask\b|TaskCollectionRef(\["ask"\]|\.ask\b)|^\s*ask: (\{|z\.)|\{ ask: \{|\.ask\.(kind|prompt)\b/,
    rules: ["ask-symbol", "ask-symbol-in-docs", "ask-mark"],
    why: "a task's questions (FIX-2133): a question's `ask` and the midway ask that opens one, a question to the user",
  },
  {
    path: /^(packages\/(orchestration|workforce)\/(src|test)\/|apps\/docs\/(docs|guides)\/|packages\/(orchestration|workforce)\/README\.md$)/,
    // The worker's question tool and the one-wait-per-turn rule's names only: a question to the user.
    line: /\b(turnAsked|askMidway)\b|\.ask(\.(kind|prompt)\b|\)\.toMatchObject)/,
    rules: ["ask-symbol", "ask-symbol-in-docs", "ask-mark"],
    why: "FIX-2131: the worker's question, which holds its task for the user, and the turn-asked fact it is refused on",
  },
  {
    path: /^(packages\/(orchestration|workforce)\/(src|test)\/|docs\/architecture\/hooks\.md$|docs\/contributing\/docs-revamp\/pages\/reference\/task-board\.facts\.md$|\.changeset\/[^/]+\.md$)/,
    // The point's name only (the owner's, Dec 10): a worker's question to the user, opened midway.
    line: /\bmidwayQuestionAsked(Hook|ValueSchema)?\b/,
    rules: ["ask-symbol", "ask-symbol-in-docs"],
    why: "FIX-3143: `orchestration.midwayQuestionAsked`, the point askMidway raises once a worker's question to the user is written, which Workforce fills to tell the filer",
  },
  {
    // The Task board reference names the midway question helper as orchestration exports it.
    path: /^(?:docs\/contributing\/docs-revamp\/pages|apps\/docs\/docs)\/reference\/task-(?:board|collections)(?:\.facts|\.record)?\.md$/,
    line: /\baskMidway\b/,
    rules: ["ask-symbol-in-docs"],
    why: "FIX-2699: `askMidway(ctx, board, …)`, the exported helper that opens a question midway (packages/orchestration/src/task-board/task-request.ts), named on the Task board and Task collections Reference pages (and their fact sheets and records) as the published task-board page already does",
  },
  {
    path: /^packages\/devtool\/(src\/react\/lib\/task-collection-state\.ts|test\/(task-collections-reason\.test\.tsx|task-collection-state\.test\.ts))$/,
    // The DevTool's wire mirror of a question's `ask` only, and the reason slot reading its prompt.
    line: /^\s*ask: \{ kind: string|\bask: \{ kind: "(question|review)"|\)\?\.ask\.prompt;$/,
    rules: ["ask-mark"],
    why: "FIX-2131: the DevTool's mirror of a task's questions (FIX-2133's `TaskHold`), whose `ask` is what the user was asked",
  },
  {
    path: /^packages\/harness-manager\//,
    line: /question|marker|inbox/i,
    rules: ["ask-prose", "ask-symbol", "ask-symbol-in-docs", "ask-mark"],
    why: "the harness question inbox: a coding run asking a person",
  },
  {
    path: /^packages\//,
    line: /\babortHandoff\b/,
    rules: ["handoff-symbol", "handoff-prose"],
    why: "WR-5: the engine's abort of a request record handed to its holder; not a delivery of work",
  },
  {
    path: /^packages\/engine\/(src\/(context\/(request-principal|createExecutionContext)|execution\/(runAction|types)|stores\/(types|testing\/request-store-conformance)|transports\/host\/createInboundTransportHost)\.ts|test\/(abort|request-incarnation)\.test\.ts)$/,
    // Each phrase and name the request-record and abort-controller code uses, so a new
    // "hand off" line in these files stays open until someone classifies it.
    line: /same-owner hand-off|last-write-wins hand-off|hand-off writes the holder's value|since the hand-off also replaces|\b(keepHandoff|handoffIncarnation)\b|\bhandoff( !==| ===| =$|\.controller|\.incarnation)|^\s*(const|let) handoff =|lost in the handoff|exercise the handoff|handed-off legacy record|makes the handoff atomic|incarnation \(a hand-off$|the same hand-off the enqueue-time record|the hand-off to a run|queued[-_]abort[-_]handoff|\b[sr]e?q?_queued_handoff\b|The hand-off really did rewrite|"handed off"|for a handed-off$|hand-off never rewrites|loses the race and hands off|the handed-off record|The hand-off overwrites|through the hand-off"/,
    rules: ["handoff-symbol", "handoff-prose"],
    why: "WR-5: a claimed request record, or its abort controller, passed to the run that holds it: mid-work (D3)",
  },
  {
    path: /^(packages\/engine\/(src\/transports\/(concurrency\/arbiter|host\/createInboundTransportHost)\.ts|test\/transports\/concurrency\/lease-backend\.test\.ts)|docs\/architecture\/inbound-transports\.md)$/,
    line: /ConcurrencyAdmission\.handOff|\bhandOff\(|handOff: |\batHandOff\b|^\s*\* handed off\.$|place rides|it is handed off$|cross-call handoff/,
    rules: ["handoff-symbol", "handoff-symbol-in-docs", "handoff-prose"],
    why: "D3: a queue place passed to the job that holds it once enqueued, mid-work",
  },
  {
    path: /^packages\/engine\/src\/utils\/keyed-async-gate\.ts$/,
    rules: ["handoff-prose"],
    why: "D3: a lock passed straight to the next waiter, mid-work",
  },
  {
    path: /^docs\/architecture\/state-and-scopes\.md$/,
    line: /same-owner hand-off/,
    rules: ["handoff-prose"],
    why: "WR-5: a claimed request record passed to the run that holds it, mid-work (D3)",
  },
  {
    path: /^apps\/docs\/docs\/(?:reference\/)?glossary\.md$/,
    line: /^\| \*\*Hand-off\*\* \| orchestration \| A session that was doing the work passes it to another session, mid-work\./,
    rules: ["handoff-prose"],
    why: "D3: the glossary row that defines hand-off as mid-work only",
  },
  {
    path: /^apps\/docs\/docs\/workforce\/workers-on-disk\.md$/,
    line: /`escalate` hands off to a person\./,
    rules: ["handoff-prose"],
    why: "D3: a triage worker escalating a request it is already handling to a person, mid-work",
  },
  {
    path: /^apps\/docs\/docs\/orchestration\/task-board\.md$/,
    line: /^<a id="assignees-that-hand-off"><\/a>$/,
    rules: ["handoff-prose"],
    why: "WR-18: the renamed section keeps its old anchor, so an old link still lands on it",
  },
  {
    path: /^(packages\/workforce\/README\.md|apps\/docs\/docs\/workforce\/coordinators\.md)$/,
    // FIX-1872's sentences, on a line naming `handOff` once: a stale mention beside them stays open.
    line: /^(?!.*`handOff`.*`handOff`).*(named the (coordinator's )?dispatch tool `handOff`|names `handOff` is refused)/,
    rules: ["handoff-symbol-in-docs", "handoff-prose"],
    why: "WR-25b: FIX-1872's sentences that the tool was named handOff and a worker file naming it is refused; a page can't carry the marker",
  },
  {
    path: /^(packages|apps|labs|examples|docs\/architecture|\.agents)\//,
    // A capitalized English verb ("Ask the team anything.", "Asked of the host here", "Self-Ask"),
    // on a line naming no identifier built on ask but the two tools the Ask entry admits.
    line: /^(?!.*\b\w+Ask)(?!.*\b(?!(?:askUser|askSession)\b)ask[A-Z])(?!.*\bASK_)(?!.*\bAsk[A-Z]).*\b(Ask|Asks|Asked|Asking)\b/,
    rules: ["ask-symbol", "ask-symbol-in-docs"],
    why: "WR-5: the English verb, not a name; the line names no identifier built on ask",
  },
  {
    path: /^packages\/harness-manager\//,
    rules: ["ask-prose", "ask-symbol", "ask-symbol-in-docs", "ask-mark"],
    why: "WR-3: the harness question inbox, where a coding run's ask is a question to a person",
  },
  {
    path: /^apps\/testbed\/(flows\/chat-agent\/|e2e\/smoke-ask\.spec\.ts$)|^packages\/integration-tests\/src\/scenarios\/chat-ask\.test\.ts$/,
    rules: ["ask-symbol", "ask-mark"],
    why: "WR-3: the Testbed's Ask mode and its clarifying question: a question to the person chatting",
  },
  {
    path: /^apps\/testbed\/(lib\/workforce-shell\.ts|components\/picked-session-panel\.tsx|test\/workforce-shell\.test\.ts)$/,
    line: /COORDINATOR_ASK|WORKER_ASKS|[Ww]orkerAsk/,
    rules: ["ask-symbol"],
    why: "WR-5: the Testbed shell's message box, where the person asks a worker; nothing waits on a task",
  },
  {
    path: /^packages\/fsdev\/src\//,
    rules: ["ask-symbol", "ask-prose"],
    why: "WR-5: the CLI asks the app who an in-process caller is; not a wait",
  },
  {
    path: /(^|\/)cascading-router(\.test|\.test-d)?\.ts$/,
    rules: ["ask-symbol", "ask-mark"],
    why: "WR-5: a cascading router level's `ask`, the evaluator it asks a question of",
  },
  {
    path: /^(packages\/core\/test\/flow-config\.test\.ts|packages\/engine\/test\/(faceted-collection|flow-instance-ownership|request-action-result|suspension-resume)\.test\.ts|packages\/integration-tests\/src\/scenarios\/request-action-result\.test\.ts|packages\/workforce\/test\/(split-resource-modules|worker-door)\.test\.ts|docs\/architecture\/action-forms\.md)$/,
    line: /\bask\??:\s*\{|askSeq/,
    rules: ["ask-mark", "ask-symbol"],
    why: "WR-5: a test flow's action named ask, a chat or approval turn a person starts; not a wait",
  },
  {
    path: /^packages\/engine\/test\/context\/request-host-e2e\.test\.ts$/,
    line: /\bask\??:\s*z\./,
    rules: ["ask-mark"],
    why: "WR-5: the ids a liveness probe asks about",
  },
  {
    path: /^packages\/orchestration\/test\/skills\/skill-activator-evaluator\.test\.ts$/,
    line: /\b[st]\.ask\(/,
    rules: ["ask-mark"],
    why: "WR-5: the test's helper that asks the skill evaluator a question",
  },
  {
    path: /^packages\/orchestration\/test\/(task-board\/task-board-park-exit-drain|collection\/answer-reentry)\.test\.ts$/,
    rules: ["ask-symbol"],
    why: "WR-3: a task parked on its worker's question to a person",
  },
  {
    path: /^packages\/workforce\/(src\/coordinator\/(coordinator-flow|coordinator-keys)\.ts|test\/(worker-discovery|project-workspace-task)\.test\.ts)$/,
    line: /COORDINATOR_ROUTE_ASK|routeAsked|askRoute|askDoor|askThroughHiredWorker|askSource|\bAsked\b/,
    rules: ["ask-symbol"],
    why: "WR-5: asking a model to route, or asking a door or a source a question; not a wait",
  },
  {
    path: /^packages\/integration-tests\/src\/two-users-one-tenant\/non-streaming-text\.test\.ts$/,
    line: /askStreamed|askGenerated/,
    rules: ["ask-symbol"],
    why: "WR-5: two actions that ask a desk a question; not a wait",
  },
  {
    path: /^packages\/workspace\/src\/host-git\.ts$/,
    line: /core\.askPass/,
    rules: ["ask-symbol"],
    why: "git's own setting name",
  },
  {
    path: /^packages\/app\/(src\/keys|test\/keys\.test)\.ts$/,
    line: /SSH_ASKPASS/,
    rules: ["ask-symbol"],
    why: "ssh's and git's own variable name, refused from a found env file",
  },
  {
    path: /^packages\/ui\/test\/render\/status-tokens\.test\.tsx$/,
    line: /never as an ask/,
    rules: ["ask-prose"],
    why: "WR-3: a person's approval or question, which a blocked task's notes are not drawn as",
  },
  {
    path: /^packages\/((core|engine)\/(src\/execution\/request-side-chain-pool\.ts|test\/request-side-chain-pool\.test\.ts)|tools\/test\/bash-moat-(purge|lifecycle)\.test\.ts)$/,
    line: /\baddTask\b/,
    rules: ["task-tool-names"],
    why: "FIX-2243: the engine's side-chain pool's addTask (or a test's stand-in pool) adds a promise to a request's pool, not a task to a collection",
  },
  {
    path: /^packages\/core\/src\/blocks\/sequencer\.ts$/,
    line: /\bpool\.addTask\(/,
    rules: ["task-tool-names"],
    why: "FIX-2243: a side chain's promise added to the request's side-chain pool, not a task",
  },
  {
    path: /^packages\/orchestration\/src\/skills\/task-tools-mixin\.ts$/,
    line: /\banswerQuestion\(/,
    rules: ["task-tool-names"],
    why: "FIX-2243: updateTask's live helper that answers a task's open question; the harness manager's removed answerQuestion() was another thing",
  },
  {
    path: /^(packages\/(workforce|fsdev)\/README\.md|apps\/docs\/docs\/workforce\/documents-on-disk\.md)$/,
    line: /\banswerQuestion\b/,
    rules: ["task-tool-names"],
    why: "FIX-2243: an example app's own block or action that answers a person's question, not a task tool",
  },

  // ---- sweep, in the contributor trees and the labs (FIX-2354) ----
  {
    path: /^(?:labs|packages\/workstation)\//,
    line: /\.ask\.(kind|prompt)\b|^\s*ask: \{|\bask: \{ kin/,
    rules: ["ask-mark"],
    why: "FIX-2354: a lab reading a task hold's `ask`, what it asks the user, as orchestration's `TaskHold` names it",
  },
  {
    path: /^(?:labs|packages\/workstation)\//,
    line: /\bASK_MARKER_IGNORED\b/,
    rules: ["ask-symbol"],
    why: "FIX-2354: a lab importing harness-manager's live ASK_MARKER_IGNORED, kept there by the harness question inbox's own exemption",
  },
  {
    path: CONTRIBUTOR,
    line: /\bAskUserQuestion\b/,
    rules: ["ask-symbol", "ask-symbol-in-docs"],
    why: "FIX-2354: Claude Code's AskUserQuestion tool, a question to a person, named as the harness spells it",
  },
  {
    path: /^(packages\/claude-code\/|\.changeset\/[^/]+\.md$)/,
    line: /\bdontAsk\b/,
    rules: ["ask-symbol", "ask-symbol-in-docs"],
    why: "FIX-2900: Claude Code's `dontAsk` permission mode, which a read-only run uses, named as the SDK spells it",
  },
  {
    path: /^\.agents\//,
    line: /\bopenQuestions\b/,
    rules: ["question-hold-names"],
    why: "FIX-2354: the epic-wake schema's openQuestions field, an epic's questions for its owner: a workflow field, not a task's hold",
  },
  {
    path: /^\.agents\/skills\/reuse-review\/SKILL\.md$/,
    line: /`waitingOn: "user"` \+ `waitingFor`/,
    rules: ["hold-names"],
    why: "FIX-2354: the skill's worked example names the row fields two old specs added, to show the duplication it catches",
  },
  {
    path: /^\.changeset\/no-compat-[\w-]+\.md$/,
    releaseNote: true,
    rules: ["question-hold-names", "task-tool-names", "handoff-symbol-in-docs", "message-budget"],
    why: "FIX-2454: the release notes that list what was removed, by its old name, so a consumer can find the uses to delete",
  },

  // ---- guard ("Seat" has no exemption at all, a task board's included) ----
  {
    id: "agent-mailbox-board",
    terms: ["mailbox"],
    // Only the files that name the board, so a stale Workforce mailbox anywhere else still counts.
    where: (path) => AGENT_MAILBOX_FILES.test(path),
    strip: /mailbox/gi,
    why: "FIX-2354: the fixpoint-labs/agent-mailbox board, where agents outside a session talk: a different thing with that name, not Workforce's coordinator",
  },
  {
    id: "field-named-kind",
    terms: ["kind"],
    strip: /\bflowKinds?\b|\bkind\s*\??:\s*Kind\b|(?<=[!=]==\s*)kind\b|\bkinds?\s*\??:|\.kinds?\b|\bkind\s*[!=]==?|["'`]kinds?["'`]|\bdata-kind\b|\bkind=\{|\bkind="|(?<=[{(,]\s*)kind(?=\s*[,})=])|\$\{kind\}|\bconst kind\b|\bof kinds\b|\blastKind\b|\bflowsByKind\b|<kind>/g,
    why: "a field named kind: the engine's flow kind or a type discriminant (BR-10)",
  },
  {
    id: "worker-detail-kind-prop",
    terms: ["kind"],
    where: (path) => /(?:^|\/)(?:WorkerDetail\.ts|worker-detail\.(?:test\.ts|stories\.tsx))$/.test(path),
    strip: /\bkind\b/gi,
    why: "`WorkerDetail`'s published `kind` prop, the flow a navigator row names (FIX-1500 S5), moved unchanged to workforce's /react entry (FIX-2627)",
  },
  {
    id: "kind-type-names",
    terms: ["kind"],
    strip: /\b\w+ErrorKind\b|\bEntryKind\b|\bTaskChangeKind\b|\bPathReport<Kind\b|\bKind extends\b|:\s*Kind\b|\b(?:WRITER|PLAIN)_KIND\b|\bworkerWriterKind\b|\b(?:suspendForUserKindOf|SuspendForUserKind)\b|\bharnessFailureKind\b|`Kind`/g,
    why: "a type discriminant's own type, core's names for what a user's stop asks (FIX-2129), core's `harnessFailureKind` reader, and the engine flow kinds a test registers (BR-10)",
  },
  {
    id: "engine-flow-kind",
    terms: ["kind"],
    strip: /\b(?:a |the |that |this |each |every |another |its |their |your )?flow(?:'s)? (?:own )?kinds?\b|\b(?:its|their) own kind\b|\bits kind is\b|\bis its kind\b|\b(?:under|at) (?:the flow's|its|their) (?:own )?kind\b|\bkind names?\b|\*\*Kind\.\*\*/gi,
    why: "the engine's flow kind: a flow's name to the engine (BR-10)",
  },
  {
    id: "english-kind",
    terms: ["kind"],
    strip: /\b(?:a|an|any|one|the same|this|that|what|which|some|every|each|another|other|same|no|either|second|different)\s+kinds?\s+of\b|\bkinds\s+of\b|\bof (?:any|that|this|each|either|one|the same) kind\b|\b(?:the same|same) kind\b|\b(?:two|three|four|five|six|seven|eight|nine|ten|\d+) kinds\b|\bkindly\b|\bkinder\b|\bBe kind\b/gi,
    why: "the English word",
  },
  {
    id: "other-kinds",
    terms: ["kind"],
    strip: /\b(?:block|item|content|event|channel|part|tool|error|message|node|trace|step|manifest|change|ask|path|entry|state)[ -]kinds?\b/gi,
    why: "another subsystem's kind",
  },
  {
    id: "core-flow-instance-type",
    terms: ["flow-instance"],
    strip: /\b(?:Any)?FlowInstance\w*|\bisFlowInstance\b|\bcreateFlowInstance\b/g,
    why: "core's type for any registered flow; the engine keeps the term (BR-10)",
  },
  {
    id: "english-room",
    terms: ["room"],
    strip: /\b(?:make|makes|making|made|leave|leaves|leaving|left|have|has|had|ran out of|run out of|out of|given|give|gives|enough|reserve|reserves|reserved|no|more|less|little|plenty of)\s+room\b|\broom\s+(?:for|to)\b|room-temperature/gi,
    why: "the English 'room for'",
  },
  {
    id: "landing-room-metaphor",
    terms: ["room"],
    where: (path) => path === "apps/build-site/public/index.html",
    strip: /\binside their room\b|\brebuild the room\b/g,
    why: "flow-state.build's headline metaphor (an assistant's room you can rebuild), not the retired coordinator term",
  },
  {
    id: "project-member",
    terms: ["member"],
    strip: /\b(?:project|org|organization|team)(?:'s)?\s+members?\b|\b(?:project|org)Members?\b|\bmembers\??\s*:|\bmembers\?(?=,)|\bone of its members\b|\.members\b|["'`]members["'`]|\bisMember\b|\bnot-a-member\b|\bprivate-has-members\b|\bnon-members?\b|\b(?:is|are|aren't|isn't|they're|not) a member of\b|\ba member of any team\b|\bmembers? of (?:both|the default) projects\b|\bmembers?\s+of\s+(?:the |a |an |that |this |its |their |your |every )?(?:shared |private )?(?:project|org|organization|team)s?\b|\b[Mm]embers only\b|\bLAB_USERS\.member\b|\bas: "member"|\bmember(?=: \{ userId)|\bu_devforce_member\b|\bdevforce-lab-verified-member\b/g,
    why: "a project's or an org's member is a user (the project's `members`), not a mailbox's",
  },
  {
    id: "project-modules-member",
    terms: ["member"],
    where: (path) => PROJECT_MODULES.test(path),
    strip: /\b[Mm]embers?\b/g,
    why: "in the projects modules and page, a member is the project's: a user its `members` lists",
  },
  {
    id: "type-member",
    terms: ["member"],
    strip: /\b(?:inherited|prototype|required|union) member\b|\bany member of a union\b|\bObject\.prototype member\b|\bno exported member\b/g,
    why: "a member of a type or an object, in TypeScript's sense",
  },
  {
    id: "chat-thread",
    terms: ["thread"],
    strip: /\bchat[ -]threads?\b|\bthread:\s*\{/gi,
    why: "a chat thread in the UI, and a coding harness's own `thread:` option, not a mailbox's",
  },
  {
    id: "registry-thread-width",
    terms: ["thread"],
    strip: /--thread-width\b/g,
    why: "the ui registry's column-width token (`--thread-width`, which its session overlay reads), set by a lab's theme and used by its screens to size their column: the registry's name for a chat column, not a mailbox's",
  },
  {
    id: "codex-thread-option",
    terms: ["thread"],
    where: (path) => /^(?:docs\/contributing\/docs-revamp\/pages|apps\/docs\/docs)\/catalog\/harnesses\/codex\./.test(path),
    strip: /`thread`/g,
    why: "the Codex block's own `thread` option, named in code font on the Codex page",
  },
  {
    id: "claude-code-style-worker-ids",
    terms: ["thread"],
    where: (path) =>
      /^(?:docs\/contributing\/docs-revamp\/pages|apps\/docs\/docs)\/catalog\/(starters\/claude-code-style|workforce\/(delegating-work|coordinators))\./.test(path),
    strip: /\bdesk\.thread(?:-coder(?:-[a-z]+)?)?\b|`thread-coder(?:-[a-z]+)?`/g,
    why: "the Claude Code-style lab's worker ids (`desk.thread`, `desk.thread-coder`), quoted as the lab ships them; the lab names its threads mode after Claude Code's",
  },
  {
    id: "subscription-modules",
    terms: ["thread", "member", "kind"],
    // FIX-2614: an event routine is a subscription, so the routine modules and tests name its thread too.
    // FIX-2651: the service flows that route and deliver to subscriptions moved out of subscriptions/ and share its words.
    // FIX-3481: the work items tests subscribe an item's session, so they name the event's thread.
    // FIX-3482: GitHub's service flow is a package of its own, with the same words.
    where: (path) =>
      /^packages\/github\/(?:src|test)\//.test(path) ||
      /^packages\/(?:workforce\/(?:src\/subscriptions\/|src\/service-flows\/|src\/routines\/|test\/subscriptions-|test\/routines(?:-seed)?\.test\.ts$)|work-items\/test\/harness\.ts$)/.test(path),
    strip: /\bthreads?\b|\bThreads?(?=[A-Z_]|\b)|(?<=[a-z])Threads?\b|\bmembers?\b|\bMEMBER\b|\bkinds?\b|(?<=\b|_)KINDS\b|(?<=[a-z])Kinds?\b/g,
    why: "an outside service's thread (a PR, an issue, a repository), a sender's `member` role there (GitHub's `MEMBER` association), and an event's kind: FIX-2471's signed subscription vocabulary, not a mailbox's thread or member, nor a worker flow",
  },
  {
    id: "routines-page-thread-field",
    terms: ["thread"],
    where: (path) => /^(?:docs\/contributing\/docs-revamp\/pages|apps\/docs\/docs)\/catalog\/workforce\/routines\./.test(path),
    strip: /"thread"(?=:)|\bthread:(?= ")/g,
    why: "an event routine's own `thread` field, the key of the outside service's pull request or topic it follows, in the Routines page's examples",
  },
  {
    id: "subscription-docs",
    terms: ["thread", "member", "kind"],
    // The pages it covered were rewritten at the docs cutover; the release note is what is left.
    releaseNote: true,
    where: (path) => path === ".changeset/fix-2614-routines.md",
    // Only on a line that names the outside service, so a mailbox's thread elsewhere on the page still counts.
    strip: /\bSCREEN_KINDS\b|(?:\bthreads?\b|\b[Mm]embers?\b|\bkinds?\b)(?=[^\n]*(?:subscri|provider|\bPR\b|pull request|repositor|outside|`thread`|canRead|github))|(?<=(?:subscri|provider|\bPR\b|pull request|repositor|outside|canRead|github)[^\n]*)(?:\bthreads?\b|\b[Mm]embers?\b|\bkinds?\b)/g,
    why: "the subscription pages' outside thread, a sender's member role and an event's kind (FIX-2471), on lines that name the outside service",
  },
  {
    id: "old-page-redirect",
    terms: ["mailbox"],
    where: (path) => path === "apps/docs/redirects.mjs",
    strip: /(?<=")\/docs\/workforce\/mailboxes(?=":)/g,
    why: "a redirect from a removed page's address, so an old link still lands",
  },
  {
    id: "registry-manifest",
    terms: ["kind", "person", "thread"],
    where: (path) => /^packages\/ui\/registry\.json$/.test(path),
    strip: /\battachmentKind\b|\bkinds?\b|\bpersons?\b|\bperson's\b|\bthreads?\b/gi,
    why: "the ui registry's own manifest, which names workforce-lines' workforce dependency: its words are the registry's",
  },

  // ---- side-chain ----
  {
    rules: ["side-chain-names", "side-chain-verb", "side-chain-contract-fields", "side-chain-path-ops", "side-chain-tier-value"],
    // Each proves behaviour ACROSS the rename boundary: a closed category that grows only with a new persisted surface.
    files: [
      // A pre-rename `phase: "work"` record fed through the one reader there is: it degrades rather than breaks.
      "packages/devtool/test/legacy-phase-record.test.ts",
      // A durable log rewritten to the pre-rename path segment: the completed child re-executes, the accepted cost.
      "packages/engine/test/side-chain-rename-continuation.test.ts",
    ],
    why: "FIX-766: the two rename-boundary tests, whose subject is the retired spelling",
  },

  // ---- tree ----
  // The resource entry keeps only these (FIX-2479). Its goal fails on any other: never widen one to reach zero.
  {
    id: "store-adapter-rows",
    rules: ["collection-row"],
    // The store adapters, the engine's own stores, and the versioned-row helper they share (`VersionedRow`).
    path: /^packages\/(?:store-[^/]+|engine\/src\/stores)\/|^packages\/contracts\/src\/helpers\/write-version\.ts$/,
    why: "a store adapter: a row is its word for what it stores (owner, 2026-11-06)",
  },
  {
    id: "ui-list-rows",
    rules: ["collection-row"],
    path: /(?:^|\/)(?:components|surfaces)\//,
    why: "a UI list module under components/ or surfaces/: a rendered row is a row (owner, 2026-11-06; FIX-2479, a path rule)",
  },
];

// ---------------------------------------------------------------------------------------------
// 3. Where the checks read
// ---------------------------------------------------------------------------------------------
//
// The sweep lists every tracked file and scans it or excludes it by an EXCLUDE rule.
// The guard puts every tracked file in exactly one area of AREAS and scans the in-scope ones.
// Both read CONTRIBUTOR for names. Widen what the checks read here, in both.

/** History: dated records the checks never rewrite. Both checks keep it out by this one rule. */
const HISTORY = /^specs\/|^spec\/|^spec-poc|^docs\/internal\/|(^|\/)CHANGELOG\.md$|^apps\/docs\/blog\/|^docs\/atlas\/|^docs\/superpowers\/|^pnpm-lock\.yaml$/;

/** A worked example a skill keeps for its shape, and says so in its header: history, not instruction. */
const KEPT_EXAMPLES = /^\.agents\/skills\/concept-doc\/example\//;

/**
 * Tooling the checks can't read as prose: scripts, CI and hook config, other harnesses' settings
 * (`.claude/skills` and `.claude/workflows` are symlinks to `.agents/`, read there), the plugin,
 * patches to other projects' packages.
 */
const TOOLING = /^scripts\/|^\.github\/|^\.husky\/|^\.omp\/|^\.claude\/|^\.cursor\/|^plugins\/|^integrations\/|^patches\//;

/** Tracked files the sweep deliberately does not read, each with its reason. */
export const EXCLUDE = [
  { path: /^docs\/contributing\/glossary\.mjs$/, over: true, why: "the glossary: it names every retired word on purpose" },
  { path: /^docs\/contributing\/docs-revamp\/pages\/reference\/glossary\.(facts|record)\.md$/, over: true, why: "the Glossary page's fact sheet and record: they read the glossary's retired words, to keep the page off them" },
  { path: HISTORY, over: true, why: "history: specs, internal notes, changelogs, blog posts, the lockfile" },
  { path: KEPT_EXAMPLES, over: true, why: "a skill's worked example, kept for its shape: history" },
  { path: TOOLING, over: true, why: "tooling: scripts, CI and hook config, other harnesses' settings, the plugin, patches to other projects' packages" },
  {
    path: /^goals\/hand-offs\//,
    over: true, why: "the FIX-1816 and FIX-1820 regression checks: ER-11 allows names only, and the closure renames them by map"
  },
  { path: /^goals\/coordinators\/(task-session-stays-open|hands-each-post-to-its-delegates|files-tasks-down-the-owners-chain)\//, over: true, why: "epic regression and coordinator checks: renamed only by the closure's map (ER-11)" },
  { path: /^goals\/vocabulary\/one-word-per-thing\//, over: true, why: "this sweep: it plants retired words on purpose" },
  { path: /^goals\/workforce-coordinators\/a-routed-post-gets-one-answer\//, over: true, why: "epic coordinator check: renamed only by the closure's map (ER-11)" },
  {
    path: /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|otf|json|jsonl|jq|ya?ml|lock|css|scss|html|txt|toml|sh|py|sql|snap|map|gitignore|npmignore|env|example|d\.ts\.map)$|(^|\/)\.[^/]+$|(^|\/)(LICENSE|Dockerfile)$/,
    why: "no prose or symbols in scope (data, assets, config)"
  },
  { path: /^(apps|packages|labs|examples)\/.*\.(md|mdx|svg)$/, why: "markdown outside the published docs and package READMEs (fixtures, worker files, app notes)" },
  { path: /^goals\/.*$/, why: "other goal files: only the rules that read goals read them" },
  { path: /(^|\/)LICENSE\.upstream$|^docs\/contributing\/(?:[^/]+\/)*figures\/.*\.svg$|^docs\/(assets\/|PROMPT_CACHING\.md$)|^(CODE_OF_CONDUCT|SECURITY|compound-engineering\.local)\.md$|^[^/]+\.(json|ya?ml|mjs)$/, why: "root config, assets and pages no rule reads" },
];

/** The guard's own test plants retired words on purpose, so it is process tooling. */
const GUARD_TEST = "packages/core/test/retired-terms-check.test.ts";

/** The guard's areas. First match wins. `scope: true` is read; `false` keeps its words by design. */
export const AREAS = [
  { id: "history", scope: false, re: new RegExp(`${HISTORY.source}|${KEPT_EXAMPLES.source}`), why: "dated records: no rewriting history" },
  {
    id: "process",
    scope: false,
    re: new RegExp(`${TOOLING.source}|^docs\\/contributing\\/glossary\\.mjs$|^docs\\/contributing\\/docs-revamp\\/pages\\/reference\\/glossary\\.(facts|record)\\.md$|^docs\\/(PROMPT_CACHING)\\.md$|^docs\\/assets\\/|^(CODE_OF_CONDUCT|SECURITY|compound-engineering\\.local)\\.md$|^${GUARD_TEST.replace(/[./]/g, "\\$&")}$`),
    why: "process tooling (this glossary and the guard's own test among them)",
  },
  { id: "goals", scope: false, re: /^goals\//, why: "tests of behaviour: renamed identifiers reach them through typecheck, their words stay" },
  { id: "config", scope: false, re: /^[^/]+\.(json|ya?ml)$|^\.changeset\/config\.json$|^eslint\.config\.mjs$|^LICENSE$|^\.gitignore$|^\.ignore$|^\.node-version$|^\.flow-state\/(settings\.json|\.gitignore)$/, why: "root configuration, and this repository's own Workstation folder" },
  { id: "package-src", scope: true, re: /^packages\/[^/]+\/src\// },
  { id: "package-tests", scope: true, re: /^packages\/[^/]+\/(test|tests|e2e)\// },
  { id: "package-other", scope: true, re: /^packages\// },
  { id: "docs-site", scope: true, re: /^apps\/docs\// },
  { id: "apps", scope: true, re: /^apps\// },
  { id: "labs", scope: true, re: /^labs\// },
  { id: "examples", scope: true, re: /^examples\// },
  // The root README is the repository's front page for readers, so it stays read for meanings too.
  // It matches here before `contributor` below, which reads it for names only in the sweep.
  { id: "reference-docs", scope: true, re: /^docs\/architecture\/|^docs\/mechanisms\/|^README\.md$/ },
  // Read for retired names only, never English meanings (FIX-2354 D1).
  { id: "contributor", scope: true, reach: "name", re: CONTRIBUTOR },
];

// ---------------------------------------------------------------------------------------------
// What each check reads from the entries. Derived, never written by hand.
// ---------------------------------------------------------------------------------------------

/** Escape `s` for use as a literal inside a regular expression. */
export const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every retirement, with the term it belongs to. A bare `{ name }` becomes one sweep rule and one guard term. */
const RETIREMENTS = ENTRIES.flatMap((entry) =>
  entry.retires.map((r) => ({ reach: "name", ...r, id: r.id ?? r.name, term: entry.term })),
);

const textChecksOf = (r) => (r.check === undefined ? ["sweep", "guard"] : [r.check]);

/**
 * A name is read in the contributor trees too (FIX-2354 D1), in the encoding its rule already
 * reads: a code rule over the contributor trees' scripts, a page rule over their markdown. A rule
 * that names narrower files of its own (one package's surface) keeps them.
 */
const CONTRIBUTOR_CODE = new RegExp(`^(?=.*\\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$)(?:${CONTRIBUTOR.source})`);
const CONTRIBUTOR_DOCS = new RegExp(`^(?=.*\\.(md|mdx)$)(?:${CONTRIBUTOR.source})`);
const IN_CONTRIBUTOR_TREES = new Map([
  [CODE, [CONTRIBUTOR_CODE]],
  [PUBLISHED, [CONTRIBUTOR_DOCS]],
  [CODE_OR_PUBLISHED, [CONTRIBUTOR_CODE, CONTRIBUTOR_DOCS]],
  [CODE_PUBLISHED_OR_NOTES, [CONTRIBUTOR_CODE, CONTRIBUTOR_DOCS]],
]);
const withContributor = (r) => {
  const more = r.reach === "name" ? IN_CONTRIBUTOR_TREES.get(r.files) : undefined;
  return more === undefined ? r : { ...r, files: new RegExp([r.files, ...more].map((re) => re.source).join("|")) };
};

/** The sweep's rules: `{ id, files, pattern, pathName? }`. */
export const SWEEP_RULES = RETIREMENTS.filter((r) => textChecksOf(r).includes("sweep")).map((r) =>
  withContributor(
    r.check === "sweep"
      ? r
      : { ...r, files: REACH_FILES[r.reach], pattern: new RegExp(`(?<![\\w$])${escapeRe(r.name)}(?![\\w$])`) },
  ),
);

/** The guard's terms: `{ id, re, say, ground? }`, each `re` global. */
export const GUARD_TERMS = RETIREMENTS.filter((r) => textChecksOf(r).includes("guard")).map((r) =>
  r.check === "guard" ? r : { ...r, re: new RegExp(`(?<![\\w$])${escapeRe(r.name)}(?![\\w$])`, "g"), say: r.term },
);

/** The guard's whole-tree rules. One today: the resource entry's. */
export const TREE_RULES = RETIREMENTS.filter((r) => r.check === "tree");

/** The side-chain check's names by position: `any`, `called`, `contract-field`, `path-op`, `tier-value`. */
export const SIDE_CHAIN = RETIREMENTS.filter((r) => r.check === "side-chain").reduce((by, r) => {
  const position = r.position ?? "any";
  by[position] = [...(by[position] ?? []), ...(r.names ?? [r.name])];
  return by;
}, /** @type {Record<string, string[]>} */ ({}));

/** The exemptions each check reads, keyed by the retirements they name. */
const byCheck = (check) => {
  const ids = new Set(RETIREMENTS.filter((r) => textChecksOf(r).includes(check)).map((r) => r.id));
  return EXEMPTIONS.filter((e) => (e.rules ?? e.terms).every((id) => ids.has(id)) && (check === "guard") === (e.terms !== undefined));
};
export const SWEEP_EXEMPTIONS = byCheck("sweep");

/**
 * Every exemption its author flagged `releaseNote: true`, of any check: the path names pending
 * changesets and nothing else. The guard holds each to that against the tracked tree.
 */
export const RELEASE_NOTE_EXEMPTIONS = EXEMPTIONS.filter((e) => e.releaseNote === true);

/** The bare retirements: they name no check, so the sweep and the guard both read them. */
const BARE = new Set(RETIREMENTS.filter((r) => r.check === undefined).map((r) => r.id));

/**
 * A sweep-shaped exemption that keeps a bare retirement keeps it for the guard too, so one
 * exemption gives both checks one answer (D2): in the files it names, on the lines it keeps,
 * the guard strips the retired name. Exported so the guard's control builds its plants the
 * same way the glossary's own exemptions are built.
 * @param {{ path: RegExp, rules: string[], why: string, line?: RegExp, releaseNote?: boolean }} e
 * @param {string} id
 */
export function sharedGuardExemption(e, id) {
  const terms = e.rules.filter((rule) => BARE.has(rule));
  const res = GUARD_TERMS.filter((t) => terms.includes(t.id)).map((t) => t.re);
  return {
    id,
    terms,
    why: e.why,
    releaseNote: e.releaseNote === true,
    where: (path) => e.path.test(path),
    strip: (_path, line) => (e.line && !e.line.test(line.trim()) ? line : res.reduce((l, re) => l.replace(re, " "), line)),
  };
}

const SHARED_GUARD_EXEMPTIONS = SWEEP_EXEMPTIONS.filter((e) => e.rules.some((id) => BARE.has(id))).map((e, i) =>
  sharedGuardExemption(e, `shared-${i}-${e.rules.filter((id) => BARE.has(id)).join("+")}`),
);
export const GUARD_EXEMPTIONS = [...byCheck("guard"), ...SHARED_GUARD_EXEMPTIONS];
export const SIDE_CHAIN_EXEMPT_FILES = byCheck("side-chain").flatMap((e) => e.files);
export const TREE_EXEMPTIONS = byCheck("tree");

/** The terms the published glossary page defines, each by exactly one row. */
export const PUBLISHED_TERMS = ENTRIES.filter((e) => e.published === true).map((e) => e.term);

// ---------------------------------------------------------------------------------------------
// The file is checked when it loads, so a bad entry fails every check at once.
// ---------------------------------------------------------------------------------------------

{
  const CHECKS = new Set(["sweep", "guard", "side-chain", "tree"]);
  const fail = (why) => {
    throw new Error(`docs/contributing/glossary.mjs: ${why}`);
  };
  const terms = new Set();
  for (const entry of ENTRIES) {
    if (typeof entry.term !== "string" || entry.term === "") fail("an entry has no term");
    if (terms.has(entry.term)) fail(`two entries for "${entry.term}"`);
    terms.add(entry.term);
    if (typeof entry.means !== "string" || entry.means === "") fail(`"${entry.term}" says nothing about what it means`);
    if (!Array.isArray(entry.retires)) fail(`"${entry.term}" has no retires list`);
  }
  const ids = new Map();
  for (const r of RETIREMENTS) {
    if (typeof r.id !== "string" || r.id === "") fail(`a retirement under "${r.term}" has neither a name nor an id`);
    if (ids.has(r.id)) fail(`the retirement "${r.id}" is under both "${ids.get(r.id)}" and "${r.term}"`);
    ids.set(r.id, r.term);
    if (r.check !== undefined && !CHECKS.has(r.check)) fail(`"${r.id}" names an unknown check "${r.check}"`);
    if (r.reach !== "name" && r.reach !== "meaning") fail(`"${r.id}" has reach "${r.reach}": say "name" or "meaning"`);
    if (r.check === undefined && typeof r.name !== "string") fail(`"${r.id}" names no check, so it needs a name`);
  }
  for (const r of SWEEP_RULES) if (!(r.files instanceof RegExp) || !(r.pattern instanceof RegExp)) fail(`the sweep rule "${r.id}" needs files and a pattern`);
  for (const r of GUARD_TERMS) if (!(r.re instanceof RegExp) || !r.re.global) fail(`the guard term "${r.id}" needs a global re`);
  for (const e of EXEMPTIONS) {
    const named = e.rules ?? e.terms;
    if (!Array.isArray(named) || named.length === 0) fail(`an exemption (${e.id ?? e.why}) keeps no retirement`);
    for (const id of named) if (!ids.has(id)) fail(`an exemption (${e.id ?? e.why}) keeps "${id}", which nothing retires`);
    if (typeof e.why !== "string" || e.why === "") fail(`an exemption keeping ${named.join(", ")} gives no reason`);
    const bare = (e.terms ?? []).filter((id) => BARE.has(id));
    if (bare.length > 0) fail(`a guard exemption (${e.id}) keeps ${bare.join(", ")}, which the sweep reads too: give it the sweep's shape (path, line, rules), which both checks read`);
  }
  const POSITIONS = new Set(["any", "called", "contract-field", "path-op", "tier-value"]);
  for (const r of RETIREMENTS) {
    if (r.check !== "side-chain") continue;
    if (!POSITIONS.has(r.position ?? "any")) fail(`"${r.id}" has side-chain position "${r.position}", which the side-chain check never reads`);
    const names = r.names ?? [r.name];
    if (names.length === 0 || names.some((n) => typeof n !== "string" || n === "")) fail(`"${r.id}" retires no side-chain name`);
  }
  if (!(SIDE_CHAIN.any?.length > 0)) fail("the side-chain check would read no retired names");
  // The side-chain check has no escape hatch: it keeps exactly the two rename-boundary tests.
  if (SIDE_CHAIN_EXEMPT_FILES.length !== 2) fail(`the side-chain exemptions must hold exactly the two rename-boundary tests; found ${SIDE_CHAIN_EXEMPT_FILES.length}`);
  const placed = SWEEP_EXEMPTIONS.length + byCheck("guard").length + byCheck("side-chain").length + TREE_EXEMPTIONS.length;
  if (placed !== EXEMPTIONS.length) fail("an exemption keeps retirements from more than one check, or in the wrong shape for its check");
}
