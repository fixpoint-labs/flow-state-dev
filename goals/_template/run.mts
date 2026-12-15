/**
 * Goal check runner — real model, real path, out of CI.
 *
 * Copy this with the goal folder, then fill in the leg: load the held-out
 * fixture, drive the real path with a real model, and assert on the
 * user-visible surface — graded against the fixture, never the implementation's
 * own internal output. The goal DSL (`goals/lib/goal.mts`) prints the
 * PASS / FAIL / CAN'T TELL verdict and sets the exit code; record each assertion
 * with `check` / `includes` / `equal`, floor every list it grades with `over`,
 * and say what was inspected with `evidence`. Split the goal into lettered legs
 * with `.leg("a", …)` once it proves more than one thing, and declare controls
 * with `.control(name, { mustFail })`.
 *
 * The shared helpers live in `goals/lib` — use them rather than re-deriving:
 * they encode the techniques in README.md → "Script techniques", and the two
 * bugs that showed up when goals hand-rolled them (a partial env strip, and
 * reading the FIRST item snapshot instead of the latest).
 *
 * Run: pnpm tsx goals/<describe>/<it>/run.mts
 */
import { join } from "node:path";
import { KITCHEN_SINK, DEFAULT_MODEL, loadFixture, messageText, readCapture, runFsdev } from "../lib/index.mts";
import { goal } from "../lib/goal.mts";

// 1. Load the held-out fixture. Nothing below should hardcode its contents —
//    swapping it for another valid input must still pass a correct impl.
const fixture = loadFixture<{ message: string; mustContain: string }>(import.meta.url);

await goal("<describe> › it <behaviour>", { model: DEFAULT_MODEL })
  .it("<what the user sees>", ({ scratch, check, includes, over, evidence }) => {
    // 2. Drive the REAL path with a REAL model, capturing the run. cwd must be
    //    the app dir — `fsdev` config search is cwd-only.
    const capturePath = join(scratch, "run.json");
    const exit = runFsdev({
      app: KITCHEN_SINK,
      flow: "<flow>",
      action: "<action>",
      input: fixture,
      model: DEFAULT_MODEL,
      capture: capturePath,
    });
    if (!check("run", exit === 0, `fsdev run exited ${exit}`)) return;

    // `readCapture` reconstructs the FINAL state of each item (latest snapshot per
    // id). Do NOT filter `item_added` and take `e.item` — streamed assistant text
    // lands in LATER snapshots, so the first one is usually empty and grading it
    // is a false FAIL.
    const capture = readCapture(capturePath);
    if (!check("completed", capture.result.success === true, `flow did not complete: ${JSON.stringify(capture.result.error ?? "unknown")}`)) return;

    // 3. Assert on the user-visible surface, graded against the fixture — NOT on
    //    implementation internals. Grade the assistant messages AND the action's
    //    terminal output together, which is the surface a user sees: either alone
    //    can miss the answer.
    //    Note: worker/block execution items are `type: "block_trace"` carrying an
    //    internal `BlockValueInternal` value — never unwrap those.
    const answer = [
      ...capture.items.filter((i) => i.type === "message" && i.role !== "user").map(messageText),
      String(capture.result.output ?? ""),
    ]
      .join("\n")
      .trim();
    // emptyIs only when empty is the claim. README → Script techniques #5.
    over("answer · text", [answer].filter((text) => text.length > 0));
    includes("answer", answer.toLowerCase(), fixture.mustContain.toLowerCase(), "the answer");

    evidence("<what was inspected, and why it can't be faked>");
  })
  .run();
