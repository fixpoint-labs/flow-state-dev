/**
 * Goal check for FIX-3538: a pull request a coding task opens with a fault in it is reviewed, mended,
 * reviewed again and followed to its merge with nobody asking; a finding nobody is left to mend is put
 * to the user; and work that waits on somebody else's pull request starts when that one merges. Legs,
 * signal and the controls are in goal.md.
 *
 * Workstation's own host (`goals/lib/pull-requests`) over HTTP, with a scripted coder and the reviewer
 * plugin on a real model, against a scripted GitHub it hears by its own poll. The one change to the
 * host is the poll's interval: a minute, not five.
 *
 * Run: pnpm tsx goals/work-items/a-pull-request-is-reviewed-to-merge/run.mts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import type { PullRequestFacts } from "@flow-state-dev/github/browser";
import { workItemView, type WorkItem } from "@flow-state-dev/work-items/browser";
import { goal, type LegContext } from "../../lib/goal.mts";
import { loadFixture, sleep, type ModulePatch } from "../../lib/index.mts";
import { namesFault, type PlantedChange } from "../../lib/pull-requests/planted.mts";
import { pullRequestHost, QUIET_MS, STEP_MS, word, type PullRequestFixture } from "../../lib/pull-requests/workstation.mts";

/** A fault, and a call of the file that only the mended one answers with `gives`. */
type Fault = PlantedChange & { readonly call: string; readonly gives: unknown };
const fixture = loadFixture<PullRequestFixture & { faults: Fault[]; sound: PlantedChange }>(import.meta.url);
/** What Workstation starts on. */
const MODEL = "openai/gpt-6-luna";
const PULL_REQUEST = "pull-request";
/** A little longer than one poll. */
const POLL_MS = 65_000;
/** How many events of a whole repository a user hears in an hour here. */
const AN_HOUR = 2;
/** In every run: {@link AN_HOUR}, and not 30. Each poll passes on only the latest, so 30 take half an hour. */
const FEW_AN_HOUR: ModulePatch = {
  module: "packages/workforce/src/service-flows/service-flow.ts",
  from: "window\\.sent >= cap",
  to: `window.sent >= (row.flow === "github-watch" ? ${AN_HOUR} : cap)`,
};
const WATCH = "packages/github/src/watch-repository.ts";
/** What each control changes in the host, beside the poll. */
const CONTROLS: Record<string, ModulePatch[]> = {
  // An item takes its checks passing for the merge.
  "merged-on-our-word": [{ module: "packages/github/src/pull-request-item.ts", from: "execute: \\(\\{ state \\}\\) => \\(", to: 'execute: ({ state, checks }: any) => (checks === "green" ? "merged" : ' }],
  // What an item waits on is heard only with the rest of its repository.
  "no-thread-follow": [
    // Taken for followed already: unfollowed, each wake would ask for the follow again, and read the repository as it did.
    { module: WATCH, from: "waitsOn === undefined \\|\\|", to: "true ||" },
    { module: WATCH, from: "await follow\\(ctx, repository, pr\\.number\\);", to: "void 0;" },
  ],
};

type Item = WorkItem<PullRequestFacts>;

async function setup(ctx: LegContext) {
  const faults = [...fixture.faults].sort(() => Math.random() - 0.5);
  const words = { mended: word(), left: word(), waiting: word() };
  const host = await pullRequestHost(ctx, fixture, {
    patches: [FEW_AN_HOUR, ...(CONTROLS[ctx.control] ?? [])],
    reviewed: { model: ctx.control === "reviewer-off" ? undefined : MODEL, changes: { [words.mended]: faults[0]!, [words.left]: faults[1]!, [words.waiting]: fixture.sound } },
  });
  const { gh, alice } = host;
  const keyOf = (n: number) => `github.com/${gh.repo}/${n}`;
  const item = async (n: number): Promise<Item | null> => (await alice.view(workItemView<PullRequestFacts>(), { type: PULL_REQUEST, key: keyOf(n) })).value;
  return {
    ...host, words, faults, keyOf, item,
    /** One of the item flow's own actions, as Alice presses it. */
    act: async (action: string, n: number, input: object): Promise<Record<string, unknown>> => {
      const sent = await alice.flow("work-item").send(action, { type: PULL_REQUEST, key: keyOf(n), ...input }, { sessionId: oneOffSessionId() });
      const settled = await sent.result({ timeoutMs: 75_000 });
      if (settled.status !== "completed") throw new Error(`${action}: ${settled.status} ${JSON.stringify(settled.error)}`);
      return settled.output as Record<string, unknown>;
    },
    /** What the file answers on pull request `n`'s latest commit: it is run, and no model reads it. */
    answers: async (n: number, { path, call }: Fault): Promise<unknown> => {
      const file = join(ctx.scratch, `${word()}.mjs`);
      writeFileSync(file, `${gh.fileOn(n, path)}\nexport const answer = ${call};\n`);
      return ((await import(file)) as { answer: unknown }).answer;
    },
    /** How many events of the repository were held back from Alice past an hour's. No route shows it, so it's read from the app's own file. */
    heldBack: (): number => {
      const db = new DatabaseSync(join(ctx.scratch, "data", "workstation.sqlite"), { readOnly: true });
      try {
        const cursors = db.prepare("SELECT state FROM resource_state WHERE resource_key LIKE 'workforce/subscription-cursors/%github-watch%'").all() as { state: string }[];
        return Math.max(0, ...cursors.map(({ state }) => Number((JSON.parse(state) as { held?: number }).held ?? 0)));
      } finally {
        db.close();
      }
    },
    /** How many reviews each reviewed commit of `n` has, and who posted them as what. */
    reviewsOf: (n: number) => gh.pull(n).reviews.map((review) => ({ head: String(review.commit_id), body: String(review.body), by: `${review.user.login} ${review.state}` })),
  };
}
type Leg = LegContext & Awaited<ReturnType<typeof setup>>;

const brief = (item: Item | null) => JSON.stringify(item === null ? null : { status: item.status, outcome: item.outcome, milestone: item.milestone, rounds: item.rounds, judged: item.judged, question: item.question, facts: item.facts });

await goal("work-items › a pull request is reviewed to its merge", { model: MODEL, issue: "FIX-3538", needs: ["AI_GATEWAY_API_KEY"] })
  .control("reviewer-off", { mustFail: ["a:the-fault-is-mended"], legs: ["a"] })
  .control("merged-on-our-word", { mustFail: ["a:not-merged-until-github-says"], legs: ["a"] })
  .control("no-thread-follow", { mustFail: ["b:heard-the-merge"], legs: ["b"] })
  .setup(setup)
  .leg("a", "a fault a coding task leaves in is found, mended and looked at again, and only GitHub's merge ends it", async (ctx: Leg) => {
    const { gh, checks, words, faults, file, pullOf, item, answers, reviewsOf, task, control, check, equal, over, until, evidence } = ctx;
    const fault = faults[0]!;
    const filed = await file("change", words.mended);
    const n = await pullOf(filed);
    if (!check("starts-wrong", JSON.stringify(await answers(n, fault)) !== JSON.stringify(fault.gives), `${fault.path} is right from the start`)) return;
    const mended = await until(async () => JSON.stringify(await answers(n, fault)) === JSON.stringify(fault.gives), (is) => is, { ms: control === "reviewer-off" ? QUIET_MS : 2 * STEP_MS, every: 2_000 });
    if (!check("the-fault-is-mended", mended, `${fault.call} gives ${JSON.stringify(await answers(n, fault))}; ${reviewsOf(n).length} reviews: ${JSON.stringify(reviewsOf(n).map(({ body }) => body))}; the item reads ${brief(await item(n))}`)) return;
    const mend = gh.pull(n).head;
    const first = reviewsOf(n)[0]!;
    check("the-review-names-it", namesFault(first.body, fault) && first.head !== mend, `the first review, of ${first.head}: ${first.body}`);

    const at = await until(() => item(n), (now) => now?.milestone === "checks", { ms: 2 * STEP_MS, every: 1_000 });
    if (!check("moves-on-when-it's-good", at?.milestone === "checks", `after ${reviewsOf(n).length} reviews the item reads ${brief(at)}`)) return;
    const reviews = over("reviews", reviewsOf(n));
    check("the-fix-is-reviewed", reviews.some(({ head }) => head === mend), `the fix is ${mend}, and the reviews are of ${reviews.map(({ head }) => head).join(", ")}`);
    equal("one-review-a-commit", new Set(reviews.map(({ head }) => head)).size, reviews.length, "commits reviewed, against reviews");
    equal("only-comments", [...new Set(reviews.map(({ by }) => by))], ["goal-agent COMMENTED"], "who posted them, as what");

    // The coder may still answer the last review, so the checks are reported on whatever its latest commit is.
    const pass = () => checks.forEach((name) => gh.check(gh.pull(n).head, name, "success"));
    await until(() => (pass(), item(n)), (now) => now?.milestone === "merged" || now?.status === "done", { ms: STEP_MS, every: 1_000 });
    await sleep(5_000);
    const green = await item(n);
    if (!check("not-merged-until-github-says", green?.status !== "done" && green?.outcome === null && green.milestone === "merged", `with its checks passed and nothing merged the item reads ${brief(green)}`)) return;
    gh.merge(n);
    const done = await until(() => item(n), (now) => now?.status === "done", { ms: STEP_MS, every: 1_000 });
    equal("done-at-the-merge", [done?.status, done?.outcome], ["done", "merged"], "the item after the merge");
    equal("task-done", (await until(() => task(filed.task), (now) => now.status === "done", { ms: STEP_MS, every: 1_000 })).status, "done", "the task after the merge");
    evidence(`#${n}, ${fault.path}: ${reviews.length} reviews, ${done?.rounds.reviewed} rounds. The first: ${first.body.replace(/\s+/g, " ")}`);
  })
  .leg("c", "with its coding task cancelled, a finding is put to the user, and a new task mends it", async (ctx: Leg) => {
    const { gh, words, faults, file, pullOf, item, act, answers, reviewsOf, cancel, check, equal, until, evidence } = ctx;
    const fault = faults[1]!;
    const filed = await file("change", words.left);
    const n = await pullOf(filed);
    await cancel(filed.task);
    const asked = (number: number) => until(() => item(n), (now) => now?.question?.number === number, { ms: STEP_MS, every: 1_000 });
    const what = await asked(1);
    if (!check("asks-what-to-do", what?.question?.options.includes("Have a coding task fix it") === true, `the item reads ${brief(what)}; reviews: ${JSON.stringify(reviewsOf(n).map(({ body }) => body))}`)) return;
    equal("one-review-then-waits", [reviewsOf(n).length, gh.pull(n).head], [1, reviewsOf(n)[0]!.head], "the reviews, and the commit they're of");
    await act("answer", n, { number: 1, answer: "Have a coding task fix it" });
    const who = await asked(2);
    if (!check("asks-who", who?.question?.options.includes(fixture.coder) === true, `the item reads ${brief(who)}`)) return;
    await act("answer", n, { number: 2, answer: fixture.coder });
    const mended = await until(async () => JSON.stringify(await answers(n, fault)) === JSON.stringify(fault.gives), (is) => is, { ms: STEP_MS, every: 2_000 });
    if (!check("a-new-task-mends-it", mended, `${fault.call} gives ${JSON.stringify(await answers(n, fault))}; the item reads ${brief(await item(n))}`)) return;
    const again = await until(() => item(n), (now) => now?.milestone === "checks", { ms: 2 * STEP_MS, every: 1_000 });
    check("its-fix-is-reviewed", again?.milestone === "checks" && reviewsOf(n).at(-1)!.head === gh.pull(n).head, `the item reads ${brief(again)} after ${reviewsOf(n).length} reviews`);
    evidence(`#${n}, ${fault.path}: asked "${what!.question!.text}", then ${reviewsOf(n).length} reviews`);
  })
  .leg("b", "work that waits on somebody else's pull request starts when that merges, after the hour's events are used up", async (ctx: Leg) => {
    const { gh, words, file, pullOf, item, act, reviewsOf, keyOf, heldBack, control, check, equal, until, evidence } = ctx;
    const ours = await pullOf(await file("draft", words.waiting));
    await until(() => item(ours), (now) => now?.facts?.state === "draft", { ms: STEP_MS, every: 1_000 });
    const theirs = gh.openOutside(`Change the region ${word()}`, { "docs/region.md": "Frankfurt\n" });
    const seen = await until(() => item(theirs), (now) => now?.facts != null, { ms: STEP_MS, every: 1_000 });
    if (!check("theirs-has-an-item", seen !== null && seen.forUser === null && seen.holder === null, `somebody else's pull request reads ${brief(seen)}`)) return;
    const linked = await act("link", ours, { link: "blockedBy", to: { type: PULL_REQUEST, key: keyOf(theirs) } });
    if (!check("linked", linked.refused === undefined, `the link was refused: ${JSON.stringify(linked)}`)) return;
    gh.ready(ours);
    let others = 0;
    for (; others < 3 * AN_HOUR && heldBack() === 0; others++) {
      gh.openOutside(`Note ${word()}`, { [`docs/note-${others}.md`]: `${word()}\n` });
      await until(heldBack, (held) => held > 0, { ms: POLL_MS, every: 2_000 });
    }
    if (!check("hour-used-up", heldBack() > 0, `after ${others} other events none was held back`)) return;
    await sleep(QUIET_MS);
    equal("starts-nothing", [(await item(ours))?.facts?.state, reviewsOf(ours).length], ["open", 0], "ours once it's ready, and its reviews, while the other is open");
    equal("theirs-costs-nothing", reviewsOf(theirs), [], "the reviews of somebody else's");
    gh.merge(theirs);
    const started = await until(() => reviewsOf(ours).length, (count) => count > 0, { ms: control === "" ? STEP_MS : 2 * QUIET_MS, every: 1_000 });
    check("heard-the-merge", started > 0, `with the other merged ours has no review. The other reads ${brief(await item(theirs))}, ours ${brief(await item(ours))}`);
    evidence(`#${ours} waited on #${theirs} through ${others} other events, past the ${AN_HOUR} heard in an hour, and was reviewed after its merge: ${reviewsOf(ours)[0]?.body.replace(/\s+/g, " ")}`);
  })
  .run();
