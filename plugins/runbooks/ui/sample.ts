/** The sample: one runbook and its runs, made by the same rules as real ones. It lives in the page and is never stored. */
import { applyRun, begin, currentOf, type Heard, phaseOf, type Run, type Runbook, type RunEdit } from "./rules";

const HOUR = 3_600_000;
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
const step = (id: string, title: string, owner: string | null, proof: string, how = "", approval = owner !== null, days: number | null = null) => ({ id, title, how, owner, ownerName: owner === null ? "" : owner, proof, approval, days });
const book: Runbook = {
  id: "sample",
  name: "Product release",
  about: "Every time a new version goes out to customers.",
  version: 1,
  updatedAt: 0,
  steps: [
    step("changes", "List what changed in {version}", "Researcher", "Every change with its link", "Read the merged changes since the last release. Leave out anything customers won’t notice."),
    step("notes", "Write the release notes", "Writer", "One line per change, in plain words", "Lead with what customers asked for. No internal names.", true, 1),
    step("support", "Tell support what to expect", null, "A link to the message"),
    step("publish", "Publish {version} and the notes", null, "The address of the published notes", "", false, 3),
    step("check", "Check the notes page says {version}", "Researcher", "The page’s own heading", "", false),
  ],
};
const CHANGES = `**Six changes since 1.7**

1. Export to CSV from any table: https://example.com/changes/412
2. Search finds archived projects: https://example.com/changes/418
3. Invoices show the tax number: https://example.com/changes/421
4. Faster first load on phones: https://example.com/changes/425
5. Fixed: dates shifted by a day in exports: https://example.com/changes/430
6. Fixed: invites sent twice: https://example.com/changes/433`;
const NOTES = `## What’s new in 1.8

- **Export any table to CSV.** The button is at the top right of every table.
- **Search finds archived projects.** They come last, marked as archived.
- **Your tax number on invoices.** Add it once under Billing.
- **Quicker on phones.** The first screen loads in about half the time.

Also fixed: dates in exports no longer shift by a day, and invites go out once.`;

/** Play `run` on: each act so many hours after the last. */
const played = (run: Run, acts: readonly (readonly [hours: number, edit: RunEdit | Heard])[]): Run => {
  let now = run.startedAt;
  return acts.reduce((state, [hours, edit]) => applyRun(state, edit, (now += hours * HOUR)), run);
};
const given = (at: number, turn: number, start: number, after: number, text: string, quote: string): (readonly [number, RunEdit | Heard])[] => [
  [0, { do: "claim", at, turn, by: "sample", sessionId: `${at}` }],
  [0, { do: "filed", at, turn, taskId: `${at}-${turn}` }],
  [after, { do: "heard", at, turn, taskId: `${at}-${turn}`, sessionId: `${at}`, result: { how: "completed", text, at: start } }],
  [0, { do: "checked", at, turn, check: { met: quote !== "", quote, missing: quote === "" ? "Two changes have no line." : "", failed: false } }],
];

export function sampleOf(now: number): { runbook: Runbook; runs: readonly Run[] } {
  const whole = (id: string, version: string, startedAt: number, waits: readonly number[]): Run => {
    const at = (hours: number) => startedAt + hours * HOUR;
    let t = 0;
    const next = (hours: number) => at((t += hours));
    const wait = (i: number) => {
      t += waits[i]!;
      return waits[i]!;
    };
    return played(begin(book, { id, name: version, values: { version }, zone: ZONE }, startedAt), [
      ...given(0, 1, next(0.2), 0.2, CHANGES, "Six changes since 1.7"),
      [wait(0), { do: "approve", at: 0, turn: 1 }],
      ...given(1, 1, next(0.3), 0.3, NOTES, ""),
      [wait(1), { do: "back", at: 1, turn: 1, note: "Two fixes are missing. Add the exports and the invites." }],
      ...given(1, 2, next(0.2), 0.2, NOTES, "Your tax number on invoices."),
      [wait(2), { do: "approve", at: 1, turn: 2 }],
      [wait(3), { do: "submit", at: 2, evidence: "https://example.com/support/thread" }],
      [wait(4), { do: "submit", at: 3, evidence: "https://example.com/notes" }],
      ...given(4, 1, next(0.1), 0.1, `The page’s heading reads “What’s new in ${version}”.`, `What’s new in ${version}`),
    ]);
  };
  const older = whole("sample-6", "1.6", now - 62 * 24 * HOUR, [20, 26, 3, 22, 2]);
  const old = whole("sample-7", "1.7", now - 31 * 24 * HOUR, [5, 9, 2, 25, 1]);
  const start = now - 27 * HOUR;
  const run = played(begin(book, { id: "sample-8", name: "1.8", values: { version: "1.8" }, zone: ZONE }, start), [
    ...given(0, 1, start + 0.2 * HOUR, 0.2, CHANGES, "Six changes since 1.7"),
    [2, { do: "approve", at: 0, turn: 1 }],
    ...given(1, 1, start + 2.5 * HOUR, 0.3, NOTES, "Your tax number on invoices."),
  ]);
  return { runbook: book, runs: [run, old, older] };
}

/** The sample's teammates answer at once: `run` once whoever has the step has handed it in. */
export function handedIn(run: Run, now: number): Run {
  const at = currentOf(run);
  if (at === -1 || phaseOf(run, at, now) !== "starting") return run;
  const [text, quote] = at === 0 ? [CHANGES, "Six changes since 1.7"] : at === 1 ? [NOTES, "Your tax number on invoices."] : ["The page’s heading reads “What’s new in 1.8”.", "What’s new in 1.8"];
  return given(at, run.entries[at]!.attempts.length, now, 0, text, quote).reduce((state, [, edit]) => applyRun(state, edit, now), run);
}
