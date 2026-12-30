/**
 * Goal check, FIX-2523: a line's images reach the Workstation worker it is
 * sent to, and the line keeps them after a reload. See goal.md.
 *
 *   Host:   the Workstation's own host (`packages/workstation/host.mts`), in
 *           this process, on a SQLite store in a scratch folder, driven through
 *           the calls its page makes (its `src/app/` calls under its provider,
 *           with a follower on Lead's conversation): `upload` for each file,
 *           then `send` with the references beside the line.
 *   Input:  two fresh PNGs, a random word drawn on each. The line names
 *           neither word.
 *   Leg:    Lead names both words; a fresh client's read of the thread shows
 *           the line with both files, whose bytes read back.
 *
 * One goal-DSL leg; its tags are bare (`names-both`, `reload`). The coding
 * leg is named at `blocked` on every run.
 *
 * Control (same command): `GOAL_CONTROL=drop-attachments` patches `send` to
 * carry no files, as on `main` before this change. `names-both` and `reload`
 * must FAIL (also red: `blocked`).
 *
 * Run: pnpm tsx --tsconfig packages/workstation/tsconfig.json goals/attachments/lab-composers/run.mts
 *      (the tsconfig resolves the `@/` imports the adapter loads)
 */
import { execFileSync } from "node:child_process";
import { randomInt } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import type { FileContent } from "@flow-state-dev/core/items";
import { createInProcessFetch } from "@flow-state-dev/engine";
import { openWorkstation } from "../../../packages/workstation/host.mts";
import { filesOf, textOf } from "../../../packages/workstation/src/components/lines.tsx";
import type { ConversationView } from "../../../packages/workstation/src/lib/conversation.ts";
import { workstationScreen } from "../../workstation-lab/screen.mts";
import { goalModel, keysServing } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { wordPng } from "../reach-the-model/png.mts";

const MODEL = goalModel("openai/gpt-6-luna");
const USER_ID = "u_lab_composers";
const TURN_TIMEOUT_MS = 240_000;
const LINE = "Two images are attached. What word is written on each image? Answer with the two words only.";
const LEAD = "teammates.chief-of-staff";

/** Held-out: two of these, drawn per run. Any pair of distinct A–Z words works. */
const WORDS = [
  "MANGO", "TIGER", "PLANET", "CASTLE", "RIVER", "FALCON", "LEMON", "ORBIT", "WALNUT", "BISON",
  "CANYON", "HARBOR", "VELVET", "JUNGLE", "PEPPER", "QUARTZ", "SUMMIT", "TULIP", "ZEBRA", "KETTLE",
];

/** The latest value `watch` reports once `check` holds for it, or a throw after `ms`. */
function until<T>(watch: (on: (value: T) => void) => () => void, check: (value: T) => boolean, ms = TURN_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    let last: T | undefined;
    let stop = () => {};
    const timer = setTimeout(() => {
      stop();
      reject(new Error(`never held; last: ${JSON.stringify(last)?.slice(0, 600)}`));
    }, ms);
    stop = watch((value) => {
      last = value;
      if (!check(value)) return;
      clearTimeout(timer);
      queueMicrotask(() => stop());
      resolve(value);
    });
  });
}

/** A scratch git checkout a lab may work in: its `.gitignore` keeps a run's notes out. */
function checkout(dir: string): string {
  const git = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  mkdirSync(dir, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  writeFileSync(join(dir, ".gitignore"), ".flow-state/data/\n");
  writeFileSync(join(dir, "README.md"), "A scratch checkout.\n");
  execFileSync("git", ["-C", dir, "add", "-A"], { env: git });
  execFileSync("git", ["-C", dir, "commit", "-q", "-m", "init"], { env: git });
  return dir;
}

/** What one lab's leg read. */
interface Leg {
  reply: string;
  reloadedFiles: FileContent[];
  readBack: number[];
}

/** One user line with files, and what the lab shows for it: the turn's answer, then a fresh adapter's read of the line. */
async function legOf<View>(
  lab: { upload: (r: { data: Blob; mediaType?: string; filename?: string }) => Promise<FileContent>; send: (id: string, text: string, files: readonly FileContent[]) => Promise<void>; readFile: (file: FileContent) => Promise<Blob> },
  fresh: typeof lab,
  watch: (adapter: typeof lab, on: (view: View) => void) => () => void,
  entriesOf: (view: View) => Array<{ kind: string; text?: string; files?: FileContent[] }>,
  running: (view: View) => boolean,
  sessionId: string,
  words: string[],
): Promise<Leg> {
  const shots: FileContent[] = [];
  for (const [i, word] of words.entries()) {
    shots.push(await lab.upload({ data: new Blob([wordPng(word) as Uint8Array<ArrayBuffer>], { type: "image/png" }), mediaType: "image/png", filename: `image-${i + 1}.png` }));
  }
  await lab.send(sessionId, LINE, shots);
  const after = (view: View) => {
    const entries = entriesOf(view);
    return entries.slice(entries.findIndex((e) => e.kind === "user" && e.text === LINE) + 1);
  };
  const done = await until<View>(
    (on) => watch(lab, on),
    (view) => !running(view) && after(view).some((e) => e.kind === "assistant" || e.kind === "failed"),
  );
  const reply = after(done)
    .filter((e) => e.kind === "assistant")
    .map((e) => e.text ?? "")
    .join(" ");
  // A reload: a fresh adapter, as a reopened page reads the thread.
  const reloaded = await until<View>((on) => watch(fresh, on), (view) => entriesOf(view).some((e) => e.kind === "user" && e.text === LINE));
  const line = entriesOf(reloaded).find((e) => e.kind === "user" && e.text === LINE);
  const reloadedFiles = line?.files ?? [];
  const readBack = await Promise.all(reloadedFiles.map(async (file) => (await fresh.readFile(file)).size));
  return { reply, reloadedFiles, readBack };
}

await goal("attachments › lab composers send a line's images", { model: MODEL, issue: "FIX-2523" })
  .control("drop-attachments", {
    // The send carries the line alone, as on main before this change.
    patches: [{ module: "packages/workstation/src/app/conversations.ts", from: String.raw`attachments: \[\.\.\.attachments\] \}\);`, to: "attachments: [] });" }],
    mustFail: ["names-both", "reload"],
    alsoRed: ["blocked"],
  })
  .it("Lead names a line's two images, and the line keeps them after a reload", async ({ control, scratch, fail, check, over, say, evidence }) => {
    const key = keysServing(MODEL).find((k) => (process.env[k] ?? "") !== "");
    if (key === undefined) return void fail("blocked", `no key here serves ${MODEL}; none of ${keysServing(MODEL).join(", ")} is set`);
    rmSync(scratch, { recursive: true, force: true });
    mkdirSync(scratch, { recursive: true });
    // The default blob store is on disk under the working directory: keep it in scratch.
    process.chdir(scratch);
    const first = WORDS[randomInt(WORDS.length)]!;
    let second = first;
    while (second === first) second = WORDS[randomInt(WORDS.length)]!;
    say(`model ${MODEL}; words ${first}, ${second}${control ? `; control ${control}` : ""}`);

    // --- The Workstation lab: Lead, a generator teammate ------------------------
    const tmHost = await openWorkstation({ store: join(scratch, "workstation.sqlite"), model: MODEL, userId: USER_ID, workdir: checkout(join(scratch, "tm-repo")), runsRoot: join(scratch, "tm-runs") });
    const tmFetch = createInProcessFetch(tmHost as never) as never;
    // The lab's screen half, as a page holds it: its provider over a client, and a follower per conversation watched.
    const tmScreen = () => workstationScreen(createClient({ userId: USER_ID, baseUrl: "", fetcher: tmFetch }), { fetcher: tmFetch });
    const tm = await tmScreen();
    const leadSession = await tm.calls.open(LEAD);
    const freshTm = await tmScreen();
    const lab = (screen: typeof tm) => ({ ...screen.calls, screen });
    const lead = await legOf<ConversationView>(
      lab(tm),
      lab(freshTm),
      (adapter, on) => (adapter as ReturnType<typeof lab>).screen.watch(leadSession, (view) => on(view)),
      (view) => view.lines.map((line) => (line.kind === "user" || line.kind === "assistant" ? { kind: line.kind, text: textOf(line.item), files: filesOf(line.item) } : { kind: line.kind })),
      (view) => view.running,
      leadSession,
      [first, second],
    );
    say(`Lead replied: ${lead.reply.slice(0, 200)}`);

    // names-both: the worker read both images.
    for (const word of over("names-both · Lead · the two words", [first, second])) {
      check("names-both", lead.reply.toUpperCase().includes(word), `Lead's reply does not name ${word}: "${lead.reply.slice(0, 200)}"`);
    }
    // reload: the line keeps both files, as references whose bytes read back.
    check(
      "reload",
      lead.reloadedFiles.length === 2 && lead.reloadedFiles.every((f) => f.data.startsWith("fsd-blob:")),
      `Lead's line holds ${lead.reloadedFiles.length} files after a reload, not two references`,
    );
    if (lead.readBack.some((size) => size === 0)) fail("reload", "a file on Lead's line read back empty");

    // A coding run gets a line's files only through the task its worker files, and a filed task
    // carries no files until FIX-2522 lands. Named, never skipped.
    fail("blocked", "the coding leg waits on a filed task carrying its turn's files (FIX-2522); the generator leg above ran");

    tm.close();
    freshTm.close();
    await (tmHost as unknown as { dispose?: () => Promise<void> }).dispose?.();
    evidence(
      `words ${first}/${second}; Lead replied "${lead.reply.slice(0, 80)}", reload ${lead.reloadedFiles.length} files (${lead.readBack.join("/")} bytes)`,
    );
  })
  .run();
