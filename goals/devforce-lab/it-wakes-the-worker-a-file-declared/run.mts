/**
 * Goal check — a filed board row wakes the seat a Markdown file declared, into
 * a supervised coding run.
 *
 * **The contract gate.** Two halves of DevForce's central claim have each been
 * proved and have never met: the pentest lab shows that a post reaches workers
 * declared in Markdown, and `@flow-state-dev/harness-manager` shows that a board
 * row becomes a supervised coding run — but the thing that row reaches there is
 * hand-written TypeScript, not a worker that came out of a folder. This runs the join: one
 * tree of Markdown, pointed at once, ends with a row filed by one declared seat
 * having woken a *different* declared seat, in its own flow instance, into a run
 * whose prompt carries tokens that live only in that seat's own files — with a
 * third declared seat, on the same kind, never dispatched to.
 *
 * Model-free on purpose. A model improvising around a missing document still
 * produces a plausible commit, so a single model-backed run reports PASS on a
 * seat that read none of its own files. The gate therefore puts a scripted stub
 * in the harness slot and grades what the plumbing carried; the model-backed
 * sibling, `it-commits-from-the-workers-own-file`, drives the same tree, the same
 * hire and the same wiring with a real coding harness in that one slot.
 *
 * Legs, and the rules each one closes:
 *
 *   0  the tree's held-out tokens live where the fixture says, and nowhere else
 *   a  BR-1 BR-2      — the tree alone produces the roster; a bad tree refuses whole
 *   b  BR-3 BR-4      — each seat's own view of itself; the EM kind has no task entry
 *   c  BR-5 BR-6 BR-8 BR-9 — one row, claimed once, to the seat the board named
 *   d  BR-10 BR-11 BR-13   — the prompt, the checkout, and the settled row
 *   e  BR-7           — a filing for an instance nobody minted is refused
 *   f  BR-12 BR-14    — the done-condition is the authority, and the budget is spent
 *   g  BR-16 BR-17    — an unwalked folder loads as nothing; an org-less read is refused
 *
 * One `.it` holds every leg in order (they share one lab); a failure's tag is
 * its leg's letter. Every control is env-gated on the same command
 * (`GOAL_CONTROL=…`), read by this file, and listed by `--list`. See goal.md
 * for the contract and the anti-game.
 *
 * Run: pnpm tsx goals/devforce-lab/it-wakes-the-worker-a-file-declared/run.mts
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inMemoryStores } from "@flow-state-dev/engine";
import { runTaskBoardSegment } from "@flow-state-dev/harness-manager";
import { checkoutPathFor } from "@flow-state-dev/harness-manager/checkout";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { installWorkers, loadFixture, readTree, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import {
  LAB_ORG_ID,
  LAB_TREE,
  LAB_USER_ID,
  openLab,
  type Lab,
  type OpenLabOptions,
  type WorkerSkill,
} from "../../../packages/shift-manager/teams/devteam/host.mts";
import { harnessStub, type HarnessStubOptions, type StubRun } from "@flow-state-dev/harness-manager";
import { BASE_REF, commitAll, createScratchRepo } from "../../../packages/shift-manager/teams/devteam/scratch-repo.mts";
import { PHASE } from "../../../packages/shift-manager/teams/devteam/phase.mts";
import { sleep } from "../../lib/time.mts";
import { readyHarness } from "../../../packages/shift-manager/teams/devteam/harness.mts";
import { errorText } from "@flow-state-dev/core/helpers";

stripIntentOverrides();

interface SeatFixture {
  kind: string;
  document: string;
  skills: string[];
  instructionsToken: string;
}

interface Fixture {
  row: { issue: string; phase: string; goal: string };
  assignedSeat: string;
  silentSeat: string;
  coordinatorSeat: string;
  unknownSeat: string;
  seats: Record<string, SeatFixture>;
  /**
   * The org seats the tree declares under `org/workers/`, by id, with their
   * kind. Hired with the team seats, and outside this check's per-seat legs:
   * the Shift Coordinator runs the `coordinator` kind, which has no inspect entry.
   */
  orgWorkers: Record<string, { kind: string }>;
  /**
   * The team workers on the `coordinator` kind (`teams/<team>/workers/`), by
   * id. Hired with the others and, like the org seats, outside the per-seat
   * legs: the kind has no inspect entry.
   */
  teamCoordinators: Record<string, { kind: string }>;
  documents: string[];
  promptTokens: string[];
  tokenHomes: Record<string, string>;
  wait: { timeoutMs: number; pollMs: number };
}

const fixture = loadFixture<Fixture>(import.meta.url);
const { wait } = fixture;

/** Which perturbation this run is exercising. Empty means the real gate. */
const CONTROL = process.env.GOAL_CONTROL ?? "";


const LAB_ROOT = fileURLToPath(new URL("../../../packages/shift-manager/teams/devteam", import.meta.url));

/** The packages a flow imports to run a coding harness; the em kind imports none. */
const HARNESS_PACKAGES = [
  "@flow-state-dev/harness-manager",
  "@flow-state-dev/claude-code",
  "@flow-state-dev/codex",
  "@flow-state-dev/cursor",
] as const;

const sameSet = (seen: readonly string[], wanted: readonly string[]): boolean =>
  seen.length === wanted.length && [...seen].sort().join(",") === [...wanted].sort().join(",");

/** Every file under a directory, recursively, as [relative path, contents]. */
function filesUnder(root: string, prefix = ""): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const entry of readdirSync(root)) {
    const full = join(root, entry);
    const rel = prefix === "" ? entry : `${prefix}/${entry}`;
    if (statSync(full).isDirectory()) out.push(...filesUnder(full, rel));
    else out.push([rel, readFileSync(full, "utf8")]);
  }
  return out;
}

/**
 * A copy of the real tree with one file perturbed.
 *
 * **Derived from the real tree rather than committed as a twin pair.** A
 * committed twin has to be kept identical to the tree it stands against by
 * hand, and the failure mode when it drifts is a control that is green for the
 * wrong reason. Copying and editing one line makes the perturbation the only
 * difference by construction, and the line is visible right here.
 */
function perturbedTree(label: string, edit: (root: string) => void): string {
  const root = mkdtempSync(join(tmpdir(), `devforce-tree-${label}-`));
  cpSync(LAB_TREE, root, { recursive: true });
  edit(root);
  return root;
}

/** What the harness "did" in its checkout: write the brief's file and commit it. */
const commitWork: HarnessStubOptions["duringRun"] = (run: StubRun) => {
  writeFileSync(join(run.cwd, "GREETING.md"), "A greeting, as the brief asked.\n");
  commitAll(run.cwd, "add greeting module");
};

/** The stub options this run's control asks for. The real gate commits and finishes cleanly. */
function stubOptions(): HarnessStubOptions {
  switch (CONTROL) {
    // The run produced nothing. The done-condition is the authority on
    // completion, so the row must NOT settle — which is exactly leg (d)'s
    // claim, inverted.
    case "no-commit":
      return {};
    // A clean finish that reports it stopped at its limit, and still commits.
    // See goal.md → Findings: this control's red is a framework observation,
    // not a perturbation the lab detects.
    case "stopped-at-limit":
      return { duringRun: commitWork, outcome: "stopped-at-limit" };
    default:
      return { duringRun: commitWork };
  }
}

/** The host options this run's control asks for. Empty for the real gate. */
function controlOptions(): Partial<OpenLabOptions> {
  switch (CONTROL) {
    // The board's `coder` assignee addressed at the seat that is declared and
    // must never be reached. The row still runs; it runs on the wrong seat.
    case "address-the-reviewer":
      return { coderWorkerId: fixture.silentSeat };
    // The working seat repointed at the coordinator's document. Its own brief's
    // token can then reach the prompt by no route at all.
    case "swap-documents":
      return {
        documentOverrides: {
          [fixture.assignedSeat]: fixture.seats[fixture.coordinatorSeat]!.document,
        },
      };
    // The working seat's OWN-folder skill removed, leaving the team's. Set
    // equality catches it; a check that only excluded siblings would not.
    case "drop-own-skill":
      return {
        mutateSkills: (seatId: string, skills: WorkerSkill[]) =>
          seatId === fixture.assignedSeat
            ? skills.filter((skill) => skill.name !== "branch-naming")
            : skills,
      };
    default:
      return {};
  }
}

interface OpenedLab {
  lab: Lab;
  runs: StubRun[];
  workspace: { root: string; repo: string; baseRef: string };
}

/** Open a lab over throwaway stores and a throwaway git repository. */
async function open(label: string, over: Partial<OpenLabOptions> = {}): Promise<OpenedLab> {
  const dirs = createScratchRepo(label);
  const stub = harnessStub(stubOptions());
  const workspace = { root: dirs.root, repo: dirs.sourceRepo, baseRef: BASE_REF };
  const lab = await openLab({
    stores: inMemoryStores(),
    harnesses: [readyHarness(stub.slot)],
    workspace,
    coderWorkerId: fixture.assignedSeat,
    logger: silentLogger,
    ...controlOptions(),
    ...over,
  });
  return { lab, runs: stub.runs, workspace };
}

/** The row this check files, everywhere. */
const filing = { issue: fixture.row.issue, goal: fixture.row.goal, maxAttempts: 2 };

class UnsettledError extends Error {
  constructor(status: string | undefined, timeoutMs: number) {
    super(
      `the row never left \`running\` or \`waiting\` inside ${timeoutMs}ms (last status: ${status ?? "absent"}). ` +
        `A timeout is a failure, not a result.`,
    );
    this.name = "UnsettledError";
  }
}

/**
 * Wait until the row stops being worked, and hand back what it settled as.
 *
 * `queued` counts as settled here, deliberately: a re-queued row is the state
 * BR-14 claims, and treating it as "still running" would spin until the bound
 * and then report a timeout for a result the check wanted.
 *
 * **It throws on the bound rather than returning what it last saw.** Returning
 * the last row would let a run whose child is still in flight be reported as a
 * settled one — the same defect this lab exists to prove against.
 */
async function settled(lab: Lab, timeoutMs = wait.timeoutMs): Promise<Task> {
  return await until(lab, (row) => row.status !== "running" && row.status !== "waiting", timeoutMs);
}

/**
 * Wait until the row reaches a state no further drain can move it out of.
 *
 * Separate from {@link settled} because a re-pended row is a legitimate result
 * for one leg and an unfinished one for another, and a single helper that
 * guessed which would make one of the two legs assert on a moment.
 */
async function terminal(lab: Lab, timeoutMs = wait.timeoutMs): Promise<Task> {
  return await until(
    lab,
    (row) => row.status === "done" || row.status === "failed",
    timeoutMs,
  );
}

async function until(
  lab: Lab,
  reached: (row: Task) => boolean,
  timeoutMs: number,
): Promise<Task> {
  const deadline = Date.now() + timeoutMs;
  let row: Task | undefined;
  while (Date.now() < deadline) {
    row = await lab.featureRow(fixture.row.issue);
    if (row !== undefined && reached(row)) return row;
    await sleep(wait.pollMs);
  }
  throw new UnsettledError(row?.status, timeoutMs);
}

// ---------------------------------------------------------------------------

await goal("devforce-lab › it wakes the worker a file declared", { model: "n/a" })
  // The wrong seat runs the row, so its prompt carries none of the coder's own tokens either.
  .control("address-the-reviewer", { mustFail: ["c"], alsoRed: ["d"] })
  .control("no-commit", { mustFail: ["d"] })
  // The seat's own read names the coordinator's document too.
  .control("swap-documents", { mustFail: ["d"], alsoRed: ["b"] })
  // The seat's own read holds one skill fewer too.
  .control("drop-own-skill", { mustFail: ["d"], alsoRed: ["b"] })
  .control("stopped-at-limit", { mustFail: ["d"] })
  .it("one tree of Markdown, pointed at once: a row filed by one declared seat wakes a different declared seat into a supervised run carrying its own files' tokens, and a third is never reached", async ({ fail, evidence }) => {
    /** A failure under its leg's letter (`0`, `a`…`g`): the legs share one lab. */
    const note = fail;

    // ---- (0) the held-out tokens live where the fixture says, and only there --
    //
    // Runs before anything is built, because it is what makes every later
    // assertion mean something: a token this lab's own code could have produced
    // proves nothing was read out of a file.
    {
      const treeFiles = filesUnder(LAB_TREE);
      const codeFiles = filesUnder(LAB_ROOT).filter(([path]) => path.endsWith(".mts"));
      for (const [token, home] of Object.entries(fixture.tokenHomes)) {
        const carriers = treeFiles.filter(([, text]) => text.includes(token)).map(([path]) => path);
        if (!sameSet(carriers, [home])) {
          note("0",
            `token ${token} should live in exactly one convention file (${home}) — ` +
              `found in ${carriers.length === 0 ? "none" : carriers.join(", ")}`,
          );
        }
        const inCode = codeFiles.filter(([, text]) => text.includes(token)).map(([path]) => path);
        if (inCode.length > 0) {
          note("0", `token ${token} appears in the lab's own code (${inCode.join(", ")})`);
        }
        if (fixture.row.goal.includes(token)) note("0", `token ${token} appears in the filed row's goal`);
      }
      evidence(
        `each of the ${Object.keys(fixture.tokenHomes).length} held-out tokens lives in exactly one ` +
          `convention file, in none of the lab's ${codeFiles.length} code files, and in no part of ` +
          `the row the EM seat files`,
      );
    }

    const opened = await open("gate");
    const { lab, runs, workspace } = opened;

    try {
      // ---- (a) BR-1, BR-2 — the tree alone produced all of it ---------------
      {
        const workerIds = Object.keys(lab.workers).sort();
        const wantedSeats = [
          ...Object.keys(fixture.seats),
          ...Object.keys(fixture.orgWorkers),
          ...Object.keys(fixture.teamCoordinators),
        ];
        if (!sameSet(workerIds, wantedSeats)) {
          note("a", `hired ${JSON.stringify(workerIds)}, wanted ${JSON.stringify(wantedSeats)}`);
        }
        for (const [seatId, expected] of Object.entries({ ...fixture.seats, ...fixture.orgWorkers, ...fixture.teamCoordinators })) {
          const seat = lab.workers[seatId] as { kind?: string } | undefined;
          if (seat === undefined) continue;
          if (seat.kind !== expected.kind) {
            note("a", `${seatId} was hired into kind "${String(seat.kind)}", not "${expected.kind}"`);
          }
        }

        const docRefs = lab.roster.documents.map((doc) => doc.ref);
        if (!sameSet(docRefs, fixture.documents)) {
          note("a", `documents ${JSON.stringify(docRefs)}, wanted ${JSON.stringify(fixture.documents)}`);
        }
        // No mailbox: the team's work reaches the EM in a conversation with it.
        // Nothing loads a mailbox file any more, so the tree itself is read for one.
        const mailboxFiles = filesUnder(LAB_TREE).map(([rel]) => rel).filter((rel) => rel.endsWith("MAILBOX.md"));
        if (mailboxFiles.length > 0) note("a", `the tree holds mailbox files ${JSON.stringify(mailboxFiles)}, wanted none`);

        // BR-2, both halves. One line of one `WORKER.md` is the only difference
        // between the two trees, and the corrected twin IS the real tree.
        const badRoot = perturbedTree("unknown-kind", (root) => {
          const worker = join(root, fixture.tokenHomes[fixture.seats[fixture.assignedSeat]!.instructionsToken]!);
          writeFileSync(
            worker,
            readFileSync(worker, "utf8").replace(
              `flow: ${fixture.seats[fixture.assignedSeat]!.kind}`,
              "flow: codr",
            ),
          );
        });
        let refusal = "";
        let hiredAnyway = -1;
        try {
          const bad = await open("badtree", { root: badRoot });
          hiredAnyway = Object.keys(bad.lab.workers).length;
          await bad.lab.dispose();
        } catch (error) {
          refusal = errorText(error);
        }
        if (hiredAnyway >= 0) {
          note("a", `a tree naming an unregistered kind hired ${hiredAnyway} seats instead of refusing`);
        } else if (!refusal.includes("nothing was registered") || !refusal.includes("codr")) {
          note("a", `the refusal did not name the unregistered kind and the empty roster: ${refusal}`);
        }

        evidence(
          `one root produced ${workerIds.length} seats on ${
            new Set(Object.values(fixture.seats).map((s) => s.kind)).size
          } kinds, ${docRefs.length} documents and no mailbox; a tree naming an ` +
            `unregistered kind refused the whole roster and its corrected twin hired cleanly`,
        );
      }

      // ---- (b) BR-3, BR-4 — each seat's own view; the EM kind only takes posts
      {
        for (const [seatId, expected] of Object.entries(fixture.seats)) {
          const read = await lab.inspect(seatId);
          if (read.error !== undefined) {
            note("b", `${seatId}: its own read was refused — ${read.error}`);
            continue;
          }
          const facts = read.facts as {
            documentRef?: string;
            document?: string;
            instructions?: string;
            skillNames?: string[];
          };

          if (facts.documentRef !== expected.document) {
            note("b", `${seatId}: reads document "${facts.documentRef}", wanted "${expected.document}"`);
          }
          // Exact expected union, not presence and not sibling-exclusion: the
          // three seats share their team folder by design, so exclusion would
          // fail a correct run — and presence would pass a seat handed every
          // skill in the tree.
          if (!sameSet(facts.skillNames ?? [], expected.skills)) {
            note("b",
              `${seatId}: holds skills ${JSON.stringify(facts.skillNames)}, wanted exactly ` +
                `${JSON.stringify(expected.skills)}`,
            );
          }
          if (!(facts.instructions ?? "").includes(expected.instructionsToken)) {
            note("b", `${seatId}: its instructions do not carry ${expected.instructionsToken}`);
          }
        }

        // BR-4, on the KIND rather than on behaviour. "It did not run a harness"
        // is a fact about one run; "its only task entry is `work`, on its own
        // turn" is a fact about what the seat can ever do. That entry runs the
        // EM's own turn on a coordinator's routed task (FIX-2083), which files
        // rows for others to work: dispatching, not running a harness. Any other
        // task entry is a route to one.
        const entriesOf = (seatId: string): string[] =>
          Object.keys((lab.workers[seatId] as { task?: { actions?: object } } | undefined)?.task?.actions ?? {});
        const emEntries = entriesOf(fixture.coordinatorSeat);
        if (!sameSet(emEntries, ["onTaskReceived"])) {
          note("b",
            `${fixture.coordinatorSeat} declares task entries ${JSON.stringify(emEntries)}, wanted only ` +
              `onTaskReceived — the coordinator seat must have no route to a harness at all`,
          );
        }
        if (entriesOf(fixture.assignedSeat).length === 0) {
          note("b", `${fixture.assignedSeat} declares no task entry, so nothing could be handed to it`);
        }
        // And in the source, so the claim survives a refactor that moves the
        // slot somewhere the flow shape does not show, or runs a harness from
        // inside the task entry's turn.
        const emSource = readFileSync(join(LAB_ROOT, "workforce/flows/workers/em.mts"), "utf8");
        if (emSource.includes("harnessManager")) {
          note("b", `the em kind's own file names harnessManager`);
        }
        const harnessImports = HARNESS_PACKAGES.filter((pkg) =>
          [`"${pkg}`, `'${pkg}`].some((needle) => emSource.includes(needle)),
        );
        if (harnessImports.length > 0) {
          note("b", `the em kind's own file imports ${JSON.stringify(harnessImports)}`);
        }

        evidence(
          `each of the ${Object.keys(fixture.seats).length} seats reported its own instructions, ` +
            `document ref and exact skill union from inside a running block; the coordinator kind ` +
            `declares only its own-turn task entry, and its file never names the manager ` +
            `or imports a harness`,
        );
      }

      // ---- (c) BR-5, BR-6, BR-8, BR-9 — one row, to the seat it named -------
      {
        const filed = await lab.file(fixture.coordinatorSeat, filing);
        if (filed.error !== undefined) note("c", `filing the row was refused — ${filed.error}`);
        // The board mints the row's id; the row names its issue and phase in its payload.
        const filedTaskId = (filed.output as { taskId?: string } | undefined)?.taskId;
        const filedRow = await lab.featureRow(fixture.row.issue);
        if (filedTaskId === undefined || filedRow?.id !== filedTaskId) {
          note("c", `the EM seat filed row "${filedTaskId}", and the row naming ${fixture.row.issue} is "${filedRow?.id}"`);
        }
        const filedInput = filedRow?.input as { mode?: unknown; issue?: unknown } | undefined;
        if (filedInput?.mode !== fixture.row.phase || filedInput?.issue !== fixture.row.issue) {
          note("c", `the filed row's payload is ${JSON.stringify(filedRow?.input)}, wanted its mode and issue`);
        }

        const drained = await lab.drain(fixture.coordinatorSeat);
        if (drained.error !== undefined) note("c", `the drain was refused — ${drained.error}`);
        const row = await settled(lab);

        // The DISPATCH RECORD, and by `flowId` rather than `flowKind`: two of the
        // three seats are hired into the same kind, so a record read by kind
        // cannot tell the seat that was named from the seat that must never be
        // reached. That distinction is the whole of BR-8.
        const dispatched = await lab.dispatched(fixture.coordinatorSeat);
        const reached = dispatched.map((child) => child.workerId ?? "<none>");
        if (!sameSet(reached, [fixture.assignedSeat])) {
          note("c",
            `the drain dispatched to ${JSON.stringify(reached)}, wanted exactly ` +
              `${JSON.stringify([fixture.assignedSeat])}`,
          );
        }
        if (reached.includes(fixture.silentSeat)) {
          note("c", `${fixture.silentSeat} is declared and was dispatched to`);
        }

        // **BR-9, and only over a row that settled done.** A re-pended row SHOULD
        // be reclaimed — that is BR-14, and asserting "one row, one run" over one
        // would be asserting that a retry is a defect. The claim is about a row
        // the board has finished with.
        if (row.status === "done") {
          if (runs.length !== 1) {
            note("c", `the harness was reached ${runs.length} time(s) for one settled row, wanted 1`);
          }
          const before = runs.length;
          await lab.drain(fixture.coordinatorSeat);
          await sleep(500);
          if (runs.length !== before) {
            note("c", `a second drain over a settled row started ${runs.length - before} further run(s)`);
          }
        }

        evidence(
          `one row (${row.id}) was claimed once and handed to ${reached.join(", ")} — the seat the ` +
            `board's "${row.assignee}" assignee names — with ${fixture.silentSeat} declared on the ` +
            `same kind and absent from the dispatch record; a second drain claimed nothing`,
        );
      }

      // ---- (d) BR-10, BR-11, BR-13 — the prompt, the checkout, the row ------
      {
        const row = await lab.featureRow(fixture.row.issue);
        // The board the row sits on: the EM's own session's, under its partition.
        const rowKey = Object.keys(await lab.rows()).find((key) => key.endsWith(`/${row?.id}`));
        const epic = runTaskBoardSegment("tasks", decodeURIComponent(rowKey?.split("/")[1] ?? ""));
        // The FIRST run, deliberately: BR-10 and BR-11 are claims about what the
        // manager hands a run, and they are equally true of a retry. How many
        // runs one row gets is BR-9's claim, and it is graded there.
        const run = runs[0];
        if (run === undefined) {
          note("d", `the harness was never reached, so nothing about the run can be graded`);
        } else {
          // BR-10. Graded in the prompt the manager BUILT, never in what the run
          // produced: a model writes a plausible commit without reading anything.
          for (const token of fixture.promptTokens) {
            if (!run.prompt.includes(token)) {
              note("d",
                `the prompt does not carry ${token}, which lives only in ` +
                  `${fixture.tokenHomes[token]} — the seat did not read its own file`,
              );
            }
          }

          // BR-11. Compared against the framework's own derivation rather than
          // against a path this check spelled, so a change to that derivation
          // moves both sides together and the claim stays about the run's cwd
          // being THE derived checkout.
          const expected = checkoutPathFor(workspace.root, {
            principal: { userId: LAB_USER_ID, orgId: LAB_ORG_ID } as never,
            epic,
            issue: row?.id ?? "",
            phase: PHASE,
            // The run is named from its task: its title, led by the issue it names.
            trackerIssue: fixture.row.issue,
            ...(row?.title !== undefined ? { title: row.title } : {}),
          });
          if (run.cwd !== expected) {
            note("d", `the run's cwd was ${run.cwd}, wanted the derived checkout ${expected}`);
          }
          if (run.cwd === workspace.root || run.cwd === workspace.repo) {
            note("d", `the run was given the host's own directory rather than a checkout of its own`);
          }
          // Injective over its components — a redistribution of characters
          // between the issue and the phase must not land in the same tree.
          const shifted = checkoutPathFor(workspace.root, {
            principal: { userId: LAB_USER_ID, orgId: LAB_ORG_ID } as never,
            epic,
            issue: (row?.id ?? "").slice(0, -1),
            phase: `${(row?.id ?? "").slice(-1)}-${PHASE}`,
            trackerIssue: fixture.row.issue,
            ...(row?.title !== undefined ? { title: row.title } : {}),
          });
          if (shifted === expected) {
            note("d", `two different (issue, phase) pairs derive one checkout: ${expected}`);
          }
          if (run.resume !== null) {
            note("d", `the first attempt was offered session "${run.resume}" to resume`);
          }
        }

        // **BR-12 and BR-13, one assertion for every control.**
        //
        // A bad outcome inside a normal finish must not settle the row, and a
        // clean finish that did the work must. Both are the same question — did
        // this row settle done — so the `stopped-at-limit` control is caught
        // here, by the check that catches every other one, with no clause of its
        // own. The phase's done-condition is handed the run's stop report now and
        // refuses a budget stop, so that control goes red through this assertion
        // rather than through a special case describing why it could not.
        if (row?.status !== "done") {
          note("d",
            `the row settled "${row?.status}" after a run that finished cleanly; wanted ` +
              `"completed"${row?.feedback === undefined ? "" : ` — ${row.feedback}`}`,
          );
        }

        evidence(
          `the run was handed a prompt carrying all ${fixture.promptTokens.length} held-out tokens ` +
            `from the seat's own instructions, brief and skills, and the checkout the framework ` +
            `derives for (${row?.id}, ${PHASE}); the row settled ${row?.status}`,
        );
      }
    } finally {
      await lab.dispose();
    }

    // ---- (e) BR-7 — a filing for an instance nobody minted ------------------
    {
      const missing = await open("noseat", { coderWorkerId: fixture.unknownSeat });
      try {
        // Refused at filing, by name: a task's input is checked against the
        // worker it is for, and a worker this session can't read can't be
        // checked, so no row is written for a hand-off to reach.
        const filed = await missing.lab.file(fixture.coordinatorSeat, filing);
        if (filed.error === undefined) {
          note("e", `a filing for an unminted instance was accepted, wanted it refused`);
        } else {
          // The code, not the sentence: any other refusal (`no_project`, a misfit)
          // also names the id and ends "Nothing was filed".
          if (filed.code !== "input_unchecked") {
            note("e", `the filing was refused as "${filed.code}", wanted "input_unchecked" (an unreadable worker): ${filed.error}`);
          }
          if (!filed.error.includes(`"${fixture.unknownSeat}"`)) {
            note("e", `the refusal does not name the id it could not file for: ${filed.error}`);
          }
        }
        const drained = await missing.lab.drain(fixture.coordinatorSeat);
        if (drained.error !== undefined) note("e", `the drain after a refused filing failed: ${drained.error}`);
        // The lab is fresh, so any row at all was written by this filing.
        const rows = Object.values(await missing.lab.rows());
        if (rows.length !== 0) {
          note("e", `a refused filing left ${rows.length} row(s) on the board: ${JSON.stringify(rows.map((r) => [r.id, r.status]))}`);
        }
        if (missing.runs.length !== 0) {
          note("e", `a checkout was provisioned for a hand-off that could not be delivered`);
        }
        evidence(
          `a filing naming an instance no seat minted is refused by that id, leaves no row, ` +
            `and provisions nothing`,
        );
      } finally {
        await missing.lab.dispose();
      }
    }

    // ---- (f) BR-12, BR-14 — the done-condition is the authority -------------
    {
      // **Opened with its own stub, whatever the control asked for.** The state
      // this leg grades IS "the run produced nothing", so a control that made the
      // main run produce nothing would leave this leg testing the control rather
      // than the rule.
      const dirs = createScratchRepo("nowork");
      const stub = harnessStub({ finalMessage: "I ran out of room." });
      const lab = await openLab({
        stores: inMemoryStores(),
        harnesses: [readyHarness(stub.slot)],
        workspace: { root: dirs.root, repo: dirs.sourceRepo, baseRef: BASE_REF },
        coderWorkerId: fixture.assignedSeat,
        logger: silentLogger,
      });
      try {
        // A session's board retries a not-done row at once: the retry is the re-pend,
        // read off the second run's prompt rather than off a moment between attempts.
        await lab.file(fixture.coordinatorSeat, filing);
        await lab.drain(fixture.coordinatorSeat);
        const second = await terminal(lab);
        if (stub.runs.length !== 2) {
          note("f",
            `a run that finished cleanly and left no commit was run ${stub.runs.length} time(s) against a ` +
              `budget of 2 — the done-condition is meant to be the authority on completion`,
          );
        }
        if (stub.runs[1] !== undefined && !stub.runs[1].prompt.includes("not done")) {
          note("f", `the retry's prompt carries no reason the last attempt was not done`);
        }
        if (second.status !== "failed") {
          note("f", `the row settled "${second.status}" with its retry budget spent, wanted "errored"`);
        }
        if (second.attempts !== 2) {
          note("f", `the row recorded ${second.attempts} attempts against a budget of 2`);
        }
        if (stub.runs[1] !== undefined && !stub.runs[1].prompt.includes("last attempt")) {
          note("f", `the retry's prompt does not carry why the last attempt stopped`);
        }
        evidence(
          `a clean finish that produced no commit is retried with its reason attached, and ` +
            `errors it once the retry budget is spent`,
        );
      } finally {
        await lab.dispose();
      }
    }

    // ---- (g) BR-16, BR-17 — the silent folder, and the door ------------------
    {
      // BR-16. A folder no loader walks, added to a copy of the real tree: the
      // record set must be identical, which is what makes "a board declared as a
      // file would be read by nobody" a measurement rather than a belief.
      const decoyed = perturbedTree("boards", (root) => {
        mkdirSync(join(root, "teams/eng/boards/feature"), { recursive: true });
        writeFileSync(
          join(root, "teams/eng/boards/feature/BOARD.md"),
          "---\nassignees: [eng.reviewer]\n---\n\nA board declared as a file. Nothing walks this.\n",
        );
      });
      const real = await readTree(LAB_TREE);
      const withDecoy = await readTree(decoyed);
      const shape = (tree: typeof real): string =>
        JSON.stringify([
          tree.workers.map((w) => w.id).sort(),
          tree.documents.map((d) => d.ref).sort(),
        ]);
      if (shape(real) !== shape(withDecoy)) {
        note("g", `a boards/ folder changed what the tree produced: ${shape(withDecoy)}`);
      }
      // The other half of the same rule: an unwalked folder is no record, and the
      // app says so. Every file in a workforce folder is used or refused at start,
      // by path, so the board file stops the start, named, rather than loading as
      // nothing in silence.
      const started = await installWorkers(decoyed).then(
        () => undefined,
        (error: unknown) => errorText(error),
      );
      if (started === undefined) {
        note("g", "the app started on a tree holding a boards/ folder: nothing refused the board declared as a file");
      } else if (!started.includes("teams/eng/boards")) {
        note("g", `the start refused the tree, but not by the boards/ folder: ${started.slice(0, 300)}`);
      }
      // And the positive half, without which "it changed nothing" is equally
      // true of a loader that reads nothing at all: the workers/ folder beside
      // it DOES load.
      if (!withDecoy.workers.some((w) => w.id === fixture.assignedSeat)) {
        note("g", `the tree produced no ${fixture.assignedSeat}, so "an unwalked folder loads as nothing" says nothing`);
      }

      // BR-17, at the door the rule names.
      const org = await open("org");
      try {
        const refused = await org.lab.inspect(fixture.coordinatorSeat, { door: "org-less" });
        if (refused.error === undefined) {
          note("g", `an org-less read of ${fixture.coordinatorSeat} was answered rather than refused`);
        } else if (!refused.error.includes("org")) {
          note("g", `the org-less refusal does not say what was missing: ${refused.error}`);
        }
        // The positive half through the SAME door, with its org coming only from
        // the verified bearer. Graded on the seat's own facts, not just on the
        // absence of a refusal.
        const landed = await org.lab.inspect(fixture.coordinatorSeat, { door: "bearer" });
        const expected = fixture.seats[fixture.coordinatorSeat];
        if (landed.error !== undefined) {
          note("g", `the same read carrying a verified bearer did not land — ${landed.error}`);
        } else if (
          landed.facts?.worker !== fixture.coordinatorSeat ||
          landed.facts?.documentRef !== expected?.document
        ) {
          note("g",
            `the bearer read landed without ${fixture.coordinatorSeat}'s own facts: ` +
              JSON.stringify({ seat: landed.facts?.worker, documentRef: landed.facts?.documentRef }),
          );
        }
        evidence(
          `a boards/ folder loads as nothing, and the app's start refuses it by path, while the workers/ folder beside it loads, and an ` +
            `org-less read is refused at the transport door while the same read through the same ` +
            `door, carrying a verified bearer, lands with the seat's own facts`,
        );
      } finally {
        await org.lab.dispose();
      }
    }

  })
  .run();
