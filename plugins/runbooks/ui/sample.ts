/** The sample: one runbook and its runs, made by the same rules as real ones. It lives in the page and is never stored. */
import { ANYONE, applyRun, begin, currentOf, type Heard, phaseOf, type Run, type Runbook, type RunEdit } from "./rules";

const MINUTE = 60_000;
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const PULL = "Pull request";
const step = (id: string, title: string, how = "", proof = "", owner: string | null = ANYONE) => ({ id, title, how, owner, ownerName: "", proof, approval: false, days: null });
const book: Runbook = {
  id: "sample",
  name: "Pull request review",
  about: "Before anything is merged.",
  needs: [PULL],
  version: 1,
  updatedAt: 0,
  steps: [
    step("author", `Find out who wrote {${PULL}} and what it changes`, "Name the coding agent that wrote it, or the person."),
    step("first", "Review it for security, bloat and coherence", "Not by the coding agent that wrote it.", "Each finding with its file and line"),
    step("second", "Review it once more, without copying the first review", "Not by the coding agent that wrote it, nor by the first reviewer.", "Each finding with its file and line"),
    step("list", "Put both reviews into one list, the most serious first"),
    step("decide", "Merge it, or send it back", "", "", null),
  ],
};

type Part = { readonly who: string; readonly why: string; readonly text: string; readonly quote: string };
const PARTS: readonly Part[] = [
  { who: "Researcher", why: "It looks things up.", quote: "Written by Claude Code", text: "Written by Claude Code, in 3 commits.\n\nIt adds an export button to the invoice table. 6 files, 214 lines added, 12 removed. The new code is in `src/invoices/export.ts`." },
  { who: "Codex", why: "Claude Code wrote the change, so it may not review it.", quote: "src/invoices/export.ts:41", text: "**Two findings**\n\n1. `src/invoices/export.ts:41`: the customer’s name goes into the file unescaped. A name that starts with `=` runs as a formula when the file is opened.\n2. `src/invoices/table.tsx:88`: the rows are loaded a second time for the export. They are already on the page." },
  { who: "Cursor", why: "Claude Code wrote the change, and Codex did the first review.", quote: "src/invoices/export.ts:57", text: "**Two findings**\n\n1. `src/invoices/export.ts:41`: cells aren’t escaped, so a spreadsheet can run them.\n2. `src/invoices/export.ts:57`: a second date formatter. `src/lib/dates.ts` has one that does the same." },
  { who: "Writer", why: "It turns material into one clear text.", quote: "Fix before merging", text: "**Fix before merging**\n\n1. Exported cells aren’t escaped, so a customer’s name can run as a formula. `src/invoices/export.ts:41`, found by both.\n\n**Worth fixing**\n\n2. The rows are loaded twice. `src/invoices/table.tsx:88`\n3. A second date formatter. Use the one in `src/lib/dates.ts`. `src/invoices/export.ts:57`" },
  { who: "Writer", why: "You handed the decision over.", quote: "Send it back", text: "Send it back. The unescaped cells have to be fixed first, and the other two are small." },
];

type Act = readonly [minutes: number, edit: RunEdit | Heard];
/** Play `run` on: each act so many minutes after the last. */
const played = (run: Run, acts: readonly Act[]): Run => {
  let now = run.startedAt;
  return acts.reduce((state, [minutes, edit]) => applyRun(state, edit, (now += minutes * MINUTE)), run);
};
/** One hand-over: chosen, filed, handed in `minutes` later, and checked. `missing`: what the check sent it back for. */
const given = (at: number, turn: number, now: number, minutes: number, missing = ""): Act[] => {
  const { who, why, text, quote } = PARTS[at]!;
  const taskId = `${at}-${turn}`;
  return [
    [0, { do: "claim", at, turn, by: "sample", sessionId: "sample" }],
    [0, { do: "chosen", at, turn, by: "sample", doer: { id: who.toLowerCase(), name: who, why } }],
    [0, { do: "filed", at, turn, taskId }],
    [minutes, { do: "heard", at, turn, taskId, result: { how: "completed", text, at: now } }],
    [0, { do: "checked", at, turn, check: { met: missing === "", quote: missing === "" ? quote : "", missing, failed: false } }],
  ];
};

export function sampleOf(now: number): { runbook: Runbook; runs: readonly Run[] } {
  const whole = (id: string, pull: string, startedAt: number, took: readonly number[], decided: number): Run => {
    let t = startedAt;
    const acts = took.flatMap((minutes, at) => {
      t += minutes * MINUTE;
      if (at !== 2 || id !== "sample-1") return given(at, 1, t, minutes);
      const first = given(at, 1, t, minutes, "The second finding has no line number.");
      t += 2 * MINUTE;
      return [...first, ...given(at, 2, t, 2)];
    });
    return played(begin(book, { id, name: pull, values: { [PULL]: pull }, zone: ZONE }, startedAt), [...acts, ...(decided === 0 ? [] : [[decided, { do: "submit", at: 4, evidence: "" }] as Act])]);
  };
  const day = 24 * 60 * MINUTE;
  return { runbook: book, runs: [whole("sample-3", "#231", now - 31 * MINUTE, [2, 9, 8, 3], 0), whole("sample-2", "#226", now - 2 * day, [2, 7, 9, 2], 14), whole("sample-1", "#219", now - 5 * day, [1, 11, 8, 3], 42)] };
}

/** The sample's teammates answer at once: `run` once whoever has the step has handed it in. */
export function handedIn(run: Run, now: number): Run {
  const at = currentOf(run);
  if (at === -1 || phaseOf(run, at, now) !== "starting") return run;
  return given(at, run.entries[at]!.attempts.length, now, 0).reduce((state, [, edit]) => applyRun(state, edit, now), run);
}
