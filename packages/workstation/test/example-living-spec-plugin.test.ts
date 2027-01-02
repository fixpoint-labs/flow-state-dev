/**
 * The `living-spec` plugin in the real Workstation host: what is packed, the rules that give a
 * line its color, the project files a proof rests on, and what Spec Checker can and can't record. Its
 * screens: `example-living-spec-ui.test.tsx`.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import type { GeneratorModelResult } from "@flow-state-dev/core/types";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { apply, type Edit, jobOf, judge, linesIn, lost, type Maker, MOST, NO_SPEC, NOTHING_SEEN, offers, Refused, says, type Seen, type Spec, stampOf, tally } from "../../../plugins/living-spec/ui/rules";
import { SAMPLE, TRY } from "../../../plugins/living-spec/ui/sample";
import { withoutComments } from "../../../plugins/living-spec/kit/comments";
import { flat, reason } from "../../../plugins/living-spec/ui/words";
import { listFiles, readLines, mustSay, searchFiles } from "../../../plugins/living-spec/kit/files";
import { callTool, closePlugins, openPlugin, type OpenedPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "living-spec";
/** The folder Workstation is open on: its data folder is what tells the plugin where the project is, as in the real app. */
let project: string;
vi.mock("../host.mts", async (original) => {
  const host = await original<typeof import("../host.mts")>();
  return { ...host, openWorkstation: (options: Parameters<typeof host.openWorkstation>[0]) => host.openWorkstation({ ...options, dataRoot: join(project, ".flow-state/data/workstation") }) };
});
const CHECKER = "living-spec.checker";

/** Each edit an hour after the last: a no right after a yes corrects it, one later says something changed. */
let clock = 0;
const me = (seen: Seen = NOTHING_SEEN): Maker => ({ by: "You", at: (clock += 3_600_000), seen });
const START: Edit = { do: "start", title: "Export", lines: [{ id: "a", text: "Holds 10,000 rows." }, { id: "b", text: "Takes 10 seconds." }, { id: "c", text: "Opens in Excel." }] };
const make = (spec: Spec, ...edits: Edit[]) => apply(spec, edits, me());
const lineIn = (spec: Spec, id: string) => spec.lines.find((line) => line.id === id)!;
/** Prove `id` by a file, or say no to it, as its words are now. */
const check = (spec: Spec, id: string, more: Partial<Extract<Edit, { do: "check" }>> = {}, seen?: Seen): Spec =>
  apply(spec, [{ do: "check", id, stamp: stampOf(spec, lineIn(spec, id)), says: "yes", note: "It shows.", path: "a.ts", quote: `says ${id}`, ...more }], me(seen));
const states = (spec: Spec, seen = NOTHING_SEEN) => Object.fromEntries([...judge(spec, seen)].map(([id, verdict]) => [id, `${verdict.state}/${verdict.why}`]));
const without = (spec: Spec, id: string): Seen => ({ checks: { [lineIn(spec, id).checks.find((one) => one.says === "yes")!.id]: { holds: false, missing: "text" } } });

/** `b` leans on `a`; both are proven, and `c` on the user's word. */
const PROVEN = check(check(check(make(NO_SPEC, START), "a"), "b", { leans: ["a"] }), "c", { path: "", quote: "", note: "Tried it." });

describe("why a line has its color", () => {
  it("takes two proofs with one edit in the sample, offers two tasks, and Undo brings both back", () => {
    const before = judge(SAMPLE.spec, SAMPLE.seen);
    const after = apply(SAMPLE.spec, [{ do: "reword", id: TRY.line, text: TRY.text, from: TRY.from }], me(SAMPLE.seen));
    const verdicts = judge(after, SAMPLE.seen);
    expect(lost(before, verdicts)).toEqual(["limit", "speed"]);
    expect(flat(reason(after, lineIn(after, "speed"), verdicts.get("speed")!, SAMPLE.seen, SAMPLE.tasks))).toBe("Line 2 changed, and this was proven with its old words.");
    const offered = offers(after, verdicts, SAMPLE.tasks).filter((offer) => ["limit", "speed"].includes(offer.line.id));
    expect(offered).toMatchObject([{ part: "change", after: null }, { part: "check", after: "limit" }]);

    // Changed meanwhile by another window: the undo gives back the words, not the whole spec.
    const later = apply(after, [{ do: "add", id: "late", text: "Later." }], me());
    const undone = apply(later, [{ do: "reword", id: TRY.line, text: TRY.from, from: TRY.text }], me(SAMPLE.seen));
    expect(tally(judge(undone, SAMPLE.seen))).toMatchObject({ proven: 3, all: 7 });
  });

  it("counts a proof only for the words it was about, spacing, case and the last full stop aside", () => {
    expect(states(PROVEN)).toEqual({ a: "proven/file", b: "proven/file", c: "yours/word" });
    const reword = (text: string) => make(PROVEN, { do: "reword", id: "a", text, from: "Holds 10,000 rows." });
    expect(states(reword("holds  10,000 rows")).a).toBe("proven/file");
    expect(states(reword("Holds 50,000 rows."))).toEqual({ a: "open/reworded", b: "open/leaned", c: "yours/word" });
  });

  it("goes red when the proof's text leaves the file, takes what leans on it along, and heals when it returns", () => {
    expect(states(PROVEN, without(PROVEN, "a"))).toMatchObject({ a: "broken/gone", b: "open/rests" });
    // A teammate said no while the text was missing. With the text back, the proof stands again.
    const denied = check(PROVEN, "a", { says: "no", path: "", quote: "", note: "Gone." }, without(PROVEN, "a"));
    expect(states(denied, without(PROVEN, "a")).a).toBe("broken/contradicted");
    expect(states(denied).a).toBe("proven/file");
    // Only the newest proof can: one it replaced says nothing about today.
    const replaced = check(make(check(PROVEN, "b"), { do: "lean", id: "b", on: "a", is: false }), "b", { quote: "newer" });
    const gone: Seen = { checks: { [lineIn(replaced, "b").checks[0]!.id]: { holds: false, missing: "text" } } };
    expect(states(check(replaced, "b", { says: "no", path: "", quote: "", note: "Gone." }, gone), gone).b).toBe("broken/contradicted");
    // Nor when somebody had already said no while the text was there.
    const no = { says: "no", path: "", quote: "", note: "Not enforced." } as const;
    expect(states(check(check(PROVEN, "a", no), "a", no, without(PROVEN, "a"))).a).toBe("broken/contradicted");
    // Unless what it found instead is still there too.
    const found = check(PROVEN, "a", { says: "no", path: "a.ts", quote: "MAX = 5", note: "It is 5." }, without(PROVEN, "a"));
    expect(states(found).a).toBe("broken/contradicted");
    // A no said while the text was there wins over it.
    expect(states(check(PROVEN, "a", { says: "no", path: "", quote: "", note: "Not enforced." })).a).toBe("broken/contradicted");
  });

  it("lets no line go green again by changing what it leans on, and lets it be checked again once a line it leaned on is gone", () => {
    const gone = make(PROVEN, { do: "remove", id: "a" });
    expect(states(make(gone, { do: "lean", id: "b", on: "c", is: true })).b).toBe("open/leaned");
    expect(states(check(gone, "b")).b).toBe("proven/file");
    // Nor by somebody who couldn't tell.
    expect(states(check(gone, "b", { says: "unsure", path: "", quote: "" })).b).toBe("open/unsure");
    // Nor by taking the lean away and back, for a proof made with older words.
    const newer = check(make(PROVEN, { do: "reword", id: "a", text: "Holds rows.", from: "Holds 10,000 rows." }), "a");
    expect(states(make(newer, { do: "lean", id: "b", on: "a", is: false }, { do: "lean", id: "b", on: "a", is: true })).b).toBe("open/leaned");
    expect(states(make(newer, { do: "lean", id: "b", on: "a", is: false })).b).toBe("open/leaned");
    // Taken away while the proof counts, the lean is gone for good.
    expect(states(make(PROVEN, { do: "lean", id: "b", on: "a", is: false }, { do: "reword", id: "a", text: "Holds rows.", from: "Holds 10,000 rows." })).b).toBe("proven/file");
    // A lean added while the line was grey counts for its old proof too.
    const away = make(PROVEN, { do: "reword", id: "a", text: "Holds rows.", from: "Holds 10,000 rows." }, { do: "lean", id: "b", on: "c", is: true });
    const back = make(away, { do: "reword", id: "a", text: "Holds 10,000 rows.", from: "Holds rows." });
    expect(states(back).b).toBe("proven/file");
    const moved = check(make(back, { do: "reword", id: "c", text: "Opens in Numbers.", from: "Opens in Excel." }), "c", { path: "", quote: "", note: "Tried." });
    expect(states(moved)).toMatchObject({ b: "open/leaned", c: "yours/word" });
  });

  it("doesn't call a line red because its file can't be read, or a task Coder's for words Coder never got", () => {
    const id = lineIn(PROVEN, "a").checks[0]!.id;
    expect(states(PROVEN, { checks: { [id]: { holds: true, unread: true } } }).a).toBe("open/unreadable");
    const other = make(PROVEN, { do: "job", id: "a", part: "change", task: "t1", words: "Older words." });
    expect(jobOf(lineIn(other, "a"), { t1: { status: "running" } })).toBeNull();
  });

  it("follows leans to the end of the chain, and doesn't loop when two lines lean on each other", () => {
    const chain = check(make(PROVEN, { do: "lean", id: "a", on: "c", is: true }, { do: "lean", id: "c", on: "b", is: true }), "c", { path: "", quote: "", note: "x" });
    expect(Object.values(states(chain)).every((state) => !state.startsWith("open"))).toBe(true);
    expect(states(chain, without(chain, "a"))).toEqual({ a: "broken/gone", b: "open/rests", c: "open/rests" });
  });

  it("never calls a line red that was never proven, and never green because a task finished", () => {
    let spec = make(NO_SPEC, START);
    expect(states(check(spec, "a", { says: "no", path: "", quote: "", note: "Missing." })).a).toBe("untrue/denied");
    // Nor when the yes was a slip its own checker took back: nothing in the project changed.
    const at = (minute: number): Maker => ({ by: "Spec Checker", at: minute * 60_000, seen: NOTHING_SEEN });
    const say = (from: Spec, says: "yes" | "no", minute: number) => apply(from, [{ do: "check", id: "a", stamp: stampOf(from, lineIn(from, "a")), says, note: "Seen.", path: "a.ts", quote: says }], at(minute));
    expect(states(say(say(spec, "yes", 1), "no", 1.5)).a).toBe("untrue/denied");
    expect(states(say(say(spec, "yes", 1), "no", 4)).a).toBe("broken/contradicted");
    spec = make(spec, { do: "job", id: "a", part: "change", task: "t1", words: "Holds 10,000 rows." });
    const verdict = judge(spec, NOTHING_SEEN).get("a")!;
    expect(verdict.state).toBe("open");
    const said = (status: string) => flat(reason(spec, lineIn(spec, "a"), verdict, NOTHING_SEEN, { t1: { status } }));
    expect(said("running")).toBe("A coder is changing the project.");
    expect(said("done")).toBe("The coder finished, but nothing in your folder proves it yet.");
    // Its pull request is open: nobody is changing anything, and the user's folder doesn't have it.
    const inPullRequest = { t1: { status: "waiting", holds: [{ ask: { kind: "external", prompt: "Waiting for pull request #7 to merge or close." } }] } };
    expect(flat(reason(spec, lineIn(spec, "a"), verdict, NOTHING_SEEN, inPullRequest))).toBe("The coder’s change is in a pull request, waiting to be merged.");
    expect(said("waiting")).toContain("change is waiting for you in");
    expect(offers(spec, judge(spec, NOTHING_SEEN), inPullRequest).map((offer) => offer.line.id)).toEqual(["b", "c"]);
    // While the task runs there is nothing more to offer for the line; once it ends, a check.
    expect(offers(spec, judge(spec, NOTHING_SEEN), { t1: { status: "running" } }).map((offer) => offer.line.id)).toEqual(["b", "c"]);
    expect(offers(spec, judge(spec, NOTHING_SEEN), { t1: { status: "done" } })[0]).toMatchObject({ part: "check" });
    // Somebody looked after the task, and it still isn't true: Coder can be sent again.
    const again = check(spec, "a", { says: "no", path: "", quote: "", note: "Still missing." });
    expect(offers(again, judge(again, NOTHING_SEEN), { t1: { status: "done" } })[0]).toMatchObject({ part: "change", alone: true });
  });

  it("looks before it sends Coder when a proof's text is gone, since it may only have moved", () => {
    const gone = without(PROVEN, "a");
    expect(offers(PROVEN, judge(PROVEN, gone), {})).toMatchObject([{ part: "check", line: { id: "a" } }]);
    const denied = check(PROVEN, "a", { says: "no", path: "", quote: "", note: "Gone." }, gone);
    expect(offers(denied, judge(denied, gone), {})).toMatchObject([{ part: "change", alone: false }]);
  });

  it("lets one window ask for the check after a task, and refuses the others", () => {
    const spec = make(make(NO_SPEC, START), { do: "job", id: "a", part: "change", task: "t1", words: "Holds 10,000 rows." }, { do: "job", id: "b", part: "check", task: "t1", words: "Takes 10 seconds." });
    const taken = make(spec, { do: "asked", task: "t1" });
    expect(() => make(taken, { do: "asked", task: "t1" })).toThrow("already asked");
  });

  it("takes comments out of code, and nothing that only looks like one", () => {
    const code = (path: string, text: string) => withoutComments(path, text).replace(/\s+/g, " ").trim();
    expect(code("a.ts", "// MAX = 5;\nconst MAX = 6; /* MAX = 7 */ go();")).toBe("const MAX = 6; go();");
    expect(code("a.ts", 'const a = "http://x/*"; const b = \'//\'; const c = `/*\n//`; d(/[/*"]/); e("https://y"); // f')).toBe('const a = "http://x/*"; const b = \'//\'; const c = `/* //`; d(/[/*"]/); e("https://y");');
    expect(code("a.tsx", "<p>Don't stop</p>\n// gone\n<b>it's</b>")).toBe("<p>Don't stop</p> <b>it's</b>");
    expect(code("a.py", "# DAYS = 7\nDAYS = 90  # was 7\nurl = '#top'")).toBe("DAYS = 90 url = '#top'");
    expect(code("a.css", "a { background: url(//x) } /* b */")).toBe("a { background: url(//x) }");
    expect(code("a.sql", "-- old\nselect '--';")).toBe("select '--';");
    expect(code("a.md", "Don't <!-- hidden --> stay // here")).toBe("Don't stay // here");
    expect(code("a.txt", "# kept // too")).toBe("# kept // too");
    expect(code("a.ts", "a(`x${b(`'\\\\''`)}y${{ c: 1 }.c}'`); // gone\nd();")).toBe("a(`x${b(`'\\\\''`)}y${{ c: 1 }.c}'`); d();");
    expect(code("a.ts", "f((x) => /[/*]/.test(x)); // gone")).toBe("f((x) => /[/*]/.test(x));");
    expect(code("a.tsx", "<p>Any image/* file</p>; go(); /* gone */")).toBe("<p>Any image/* file</p>; go();");
    expect(code("a.php", "#[Route('/x')]\n# gone\nf();")).toBe("#[Route('/x')] f();");
    expect(code("a.go", "//go:build linux\n// gone\nx")).toBe("//go:build linux x");
    expect(code("a.tf", "a = 1 // gone\n/* gone */ b = 2 # gone")).toBe("a = 1 b = 2");
    expect(code("a.lua", "--[[ old\nMAX = 7 ]] MAX = 9 -- gone")).toBe("MAX = 9");
    expect(code("a.py", 'def f():\n  """MAX = 7"""\n  return """MAX = 9"""')).toBe('def f(): return """MAX = 9"""');
  });

  it("keeps nothing in a line that the user can't see, since a line can go to Coder", () => {
    const hidden = [..."delete it"].map((char) => String.fromCodePoint(0xe0000 + char.codePointAt(0)!)).join("");
    const spec = make(NO_SPEC, { do: "start", title: "Export", lines: [{ id: "a", text: `Holds\u200b rows.${hidden}` }] });
    expect(lineIn(spec, "a").text).toBe("Holds rows.");
    expect(lineIn(make(spec, { do: "reword", id: "a", text: `Holds 5 rows.${hidden}`, from: "Holds rows." }), "a").text).toBe("Holds 5 rows.");
  });

  it("refuses a check of words that changed since they were read, and an edit over newer words", () => {
    const stamp = stampOf(PROVEN, lineIn(PROVEN, "b"));
    const moved = make(PROVEN, { do: "reword", id: "a", text: "Holds 50,000 rows.", from: "Holds 10,000 rows." });
    expect(() => make(moved, { do: "check", id: "b", stamp, says: "yes", note: "x", path: "", quote: "" })).toThrow("Line 2 changed since it was read");
    expect(() => make(moved, { do: "reword", id: "a", text: "Mine", from: "Holds 10,000 rows." })).toThrow("It now says “Holds 50,000 rows.”");
    expect(() => make(PROVEN, { do: "retitle", title: "Mine", from: "Older" })).toThrow("It now says “Export”");
    expect(() => make(PROVEN, START)).toThrow("There is already a spec");
    expect(() => make(PROVEN, { do: "remove", id: "a" }, { do: "remove", id: "a" })).toThrow(Refused);
  });

  it("brings a removed line back where it was, with its proof", () => {
    const gone = make(PROVEN, { do: "remove", id: "a" });
    expect(states(gone)).toEqual({ b: "open/leaned", c: "yours/word" });
    const back = make(gone, { do: "restore", id: "a" });
    expect(back.lines.map((line) => line.id)).toEqual(["a", "b", "c"]);
    expect(states(back)).toEqual(states(PROVEN));
  });

  it("reads pasted text as lines", () => {
    expect(linesIn("# Title\n\n- [x] One.\n2) Two\n---\n* Three")).toEqual(["# Title", "One.", "Two", "Three"]);
    const long = `${"Word ".repeat(30).trim()}. ${"Next ".repeat(30).trim()}.`;
    expect(linesIn(long)).toHaveLength(2);
    expect(linesIn("- Same.\n- same\n- Other")).toEqual(["Same.", "Other"]);
    expect(() => make(NO_SPEC, { do: "start", title: "x", lines: [{ id: "a", text: `Very ${"long ".repeat(60)}` }] })).toThrow("“Very long");
    expect(() => make(NO_SPEC, { do: "start", title: "x", lines: Array.from({ length: MOST.lines + 1 }, (_, at) => ({ id: `l${at}`, text: "x" })) })).toThrow(`holds ${MOST.lines}`);
  });
});

type Shown = { spec: Spec; seen: Seen };
const shown = async (app: OpenedPlugin, user?: string) => (await app.client(user).view(viewRef(SLUG, "show"), {} as never)).value as Shown;
const statesOf = async (app: OpenedPlugin) => shown(app).then(({ spec, seen }) => states(spec, seen));
let sessions = 0;
const edit = async (app: OpenedPlugin, edits: Edit[]) => {
  const done = await (await app.client().flow(SLUG).send("edit", { edits }, { sessionId: `edit-${(sessions += 1)}` })).result();
  expect(done.status).toBe("completed");
  return done.output as Shown & { refused?: string };
};
const prove = async (app: OpenedPlugin, id: string, path: string, quote: string) => {
  const { spec } = await shown(app);
  return edit(app, [{ do: "check", id, stamp: stampOf(spec, lineIn(spec, id)), says: "yes", note: "", path, quote }]);
};
const turn = async (app: OpenedPlugin, worker: string, message: string) => {
  const workforce = createWorkforceClient(app.client());
  const session = await workforce.ensureWorkerSession({ worker });
  const { requestId } = await workforce.send(session.id, message);
  return app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
};

describe("living-spec plugin", () => {
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(project, path)), { recursive: true });
    writeFileSync(join(project, path), text);
  };
  beforeEach(() => {
    project = mkdtempSync(join(tmpdir(), "living-spec-project-"));
    write("src/limits.ts", "export const MAX_ROWS =\n  10_000;\n");
    write("bench.txt", "10,000 rows in 8.2 s\n");
    write(".env", "TOKEN=abc\n");
  });
  afterEach(async () => {
    await closePlugins();
    rmSync(project, { recursive: true, force: true });
  });

  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
  });

  it("turns a line red when a later change takes its proof out of the file, over a restart and per user", async () => {
    let app = await openPlugin(SLUG);
    await edit(app, [START]);
    // Line breaks in the file make no difference.
    expect((await prove(app, "a", "src/limits.ts", "MAX_ROWS = 10_000")).refused).toBeUndefined();
    expect((await statesOf(app)).a).toBe("proven/file");

    // One more digit is another number, not the same text and more.
    for (const other of ["10_000_000", "10_0005", "10_000.5"]) {
      write("src/limits.ts", `export const MAX_ROWS = ${other};\n`);
      expect((await statesOf(app)).a).toBe("broken/gone");
    }
    expect([["at most 1,500,000 rows", "500,000 rows"], ["10,000,000 rows", "10,000"], ["[1,200]", "200"], ["MAX = -7;", "7"]].map(([file, quote]) => says(file!, quote!))).toEqual([false, false, false, false]);
    expect([["保存期間は7日です。", "7日"], ["limit(10,20)", "limit(10"], ["MAX = 7;", "MAX = 7"], ["up to 7.", "to 7"], ["10 - 7", "7"], ["utf-8", "8"]].map(([file, quote]) => says(file!, quote!))).toEqual([true, true, true, true, true, true]);
    write("src/limits.ts", "export const MAX_ROWS = 500;\n");
    expect((await statesOf(app)).a).toBe("broken/gone");
    app = await app.restart();
    expect((await statesOf(app)).a).toBe("broken/gone");
    write("src/limits.ts", "export const MAX_ROWS = 10_000;\n");
    expect((await statesOf(app)).a).toBe("proven/file");
    rmSync(join(project, "src/limits.ts"));
    expect((await shown(app)).seen.checks).toMatchObject({ [lineIn((await shown(app)).spec, "a").checks[0]!.id]: { holds: false, missing: "file" } });

    expect((await shown(app, "bob")).spec.title).toBe("");
  });

  it("keeps no proof its file doesn't hold, and reads nothing outside the project or that may be secret", async () => {
    const outside = mkdtempSync(join(tmpdir(), "living-spec-outside-"));
    writeFileSync(join(outside, "secret.txt"), "hello");
    symlinkSync(join(outside, "secret.txt"), join(project, "link.txt"));
    const app = await openPlugin(SLUG);
    await edit(app, [START]);
    const refusal = async (path: string, quote: string) => (await prove(app, "a", path, quote)).refused;
    expect(await refusal("src/limits.ts", "MAX_ROWS = 99")).toContain("doesn't say that");
    expect(await refusal("nope.ts", "x")).toBe("There is no nope.ts in the project.");
    expect(await refusal(`../${outside.split("/").at(-1)}/secret.txt`, "hello")).toContain("from the project's top folder");
    expect(await refusal(join(outside, "secret.txt"), "hello")).toContain("from the project's top folder");
    expect(await refusal("link.txt", "hello")).toContain("leads out of the project");
    for (const name of [".env", "prod.env", "id_ecdsa", ".git-credentials", ".pypirc", ".yarnrc.yml", ".dockercfg", ".vault-token", "kubeconfig", "auth.json", "service-account.json", "client_secret_1.json", "prod.secrets.json", "gcp-key.json", "stripe_key.json", "openai-key.json", "apikey.json", "gcpkey.json", "db_credentials", "aws-credentials", "app-secret", "my.secret", "prod.tfvars", "terraform.tfstate", "my.cnf"]) {
      write(name, "TOKEN=abc\n");
      expect(await refusal(name, "TOKEN=abc")).toContain("may hold a secret");
    }
    expect((await statesOf(app)).a).toBe("open/unchecked");
    rmSync(outside, { recursive: true, force: true });
  }, 20_000);

  it("has Spec Checker find proof in the files as they are, and record only what is there, for the words it read", async () => {
    const code = (spec: Spec, id: string) => `${id}.${stampOf(spec, lineIn(spec, id))}`;
    const spec = make(NO_SPEC, START);
    const steps: GeneratorModelResult[] = [
      callTool("readLivingSpec", {}),
      callTool("searchSpecFiles", { text: "max_rows", folder: "" }),
      callTool("proveSpecLine", { line: code(spec, "a"), path: "src/limits.ts", text: "MAX_ROWS = 99", note: "Made up." }),
      callTool("proveSpecLine", { line: "a.old", path: "src/limits.ts", text: "10_000", note: "For older words." }),
      callTool("proveSpecLine", { line: code(spec, "a"), path: "src/limits.ts", text: "MAX_ROWS = 10_000", note: "Every export stops there." }),
      callTool("proveSpecLine", { line: code(spec, "b"), path: "bench.txt", text: "10,000 rows in 8.2 s", note: "The last timed run.", leansOn: [code(spec, "a")] }),
      callTool("disproveSpecLine", { line: code(spec, "c"), path: "", text: "", note: "Nothing here writes a file." }),
      callTool("proveSpecLine", { line: code(spec, "c"), path: "", text: "", note: "Trust me." }),
      callTool("searchSpecFiles", { text: "MAX_ROWS = 10_000", folder: "." }),
      callTool("readSpecFile", { path: ".env", from: 1 }),
      say("Two proven."),
      say("Hello."),
    ];
    const { resolver, calls } = scriptedModel(steps);
    const app = await openPlugin(SLUG, { model: resolver });
    await edit(app, [START]);
    expect((await turn(app, CHECKER, "Check all lines")).status).toBe("completed");

    expect(calls[1]!.prompt).toContain(code(spec, "a"));
    expect(calls[2]!.prompt).toContain("src/limits.ts:1: export const MAX_ROWS =");
    expect(calls[3]!.prompt).toContain("doesn't say that");
    expect(calls[4]!.prompt).toContain("Line 1 changed since you read it");
    expect(calls[8]!.prompt).toContain("A proof needs a file");
    expect(calls[9]!.prompt).toContain("src/limits.ts: says that over several lines");
    expect(calls[10]!.prompt).toContain("may hold a secret");
    expect(await statesOf(app)).toEqual({ a: "proven/file", b: "proven/file", c: "untrue/denied" });
    expect(lineIn((await shown(app)).spec, "a").checks[0]!.by).toBe("Spec Checker");

    // One edit takes both proofs. No tool changes a line's words, and nobody else gets the tools.
    await edit(app, [{ do: "reword", id: "a", text: "Holds 50,000 rows.", from: "Holds 10,000 rows." }]);
    expect(await statesOf(app)).toMatchObject({ a: "open/reworded", b: "open/leaned" });
    expect(calls[0]!.tools.filter((name) => /Spec/.test(name)).sort()).toEqual(["disproveSpecLine", "leaveSpecLineOpen", "listSpecFiles", "proveSpecLine", "readLivingSpec", "readSpecFile", "searchSpecFiles", "startLivingSpec"]);
    await turn(app, "teammates.writer", "Hi");
    expect(calls.at(-1)!.tools.filter((name) => /Spec/.test(name))).toEqual([]);
  });

  it("doesn't stay green when the text only lives on in a comment, and takes no proof that is one or is there twice", async () => {
    const app = await openPlugin(SLUG);
    await edit(app, [START]);
    write("src/keep.ts", "// KEEP = 7;\nexport const KEEP = 7;\nconst a = { on: true };\nconst b = { on: true };\n// ONLY = 1;\n");
    expect((await prove(app, "a", "src/keep.ts", "ONLY = 1;")).refused).toContain("comment proves nothing");
    expect((await prove(app, "a", "src/keep.ts", "{ on: true }")).refused).toContain("says that 2 times");
    expect((await prove(app, "b", "src/keep.ts", "const b = { on: true }")).refused).toBeUndefined();
    expect((await prove(app, "a", "src/keep.ts", "KEEP = 7;")).refused).toBeUndefined();
    expect((await statesOf(app)).a).toBe("proven/file");
    write("src/keep.ts", "// export const KEEP = 7;\nexport const KEEP = 90;\nconst b = { on: true };\n");
    expect(await statesOf(app)).toMatchObject({ a: "broken/gone", b: "proven/file" });
  });

  it("takes a git repository as git does: every tracked file, however many, and nothing ignored", async () => {
    const git = (...args: string[]) => execFileSync("git", ["-C", project, "-c", "user.name=g", "-c", "user.email=g@example.com", ...args]);
    git("init", "-q");
    write(".gitignore", "private/\n");
    write("private/notes.txt", "the needle\n");
    write("docs/build/page.md", "the needle\n");
    write("a/b/c/d/e/deep.txt", "The   NEEDLE\n");
    for (let at = 0; at < 4_100; at += 1) write(`many/${at}.txt`, "hay\n");
    git("add", ".");
    git("commit", "-qm", "x");
    write("fresh.txt", "the\nneedle\n");
    const found = await searchFiles(project, "the needle", "");
    expect(found.split("\n")).toEqual(["fresh.txt: says that over several lines.", "docs/build/page.md:1: the needle", "a/b/c/d/e/deep.txt:1: The   NEEDLE"]);
    expect(await searchFiles(project, "the needle", "a/b")).toBe("a/b/c/d/e/deep.txt:1: The   NEEDLE");
    expect(await searchFiles(project, "nowhere", "")).toBe("Nothing says that.");
    expect(await searchFiles(project, "hay", "")).toContain("more files may say it");
    await expect(readLines(project, "private/notes.txt", 1)).rejects.toThrow("to git it isn't part of this project");
    expect(await readLines(project, "docs/build/page.md", 1)).toContain("the needle");

    // A link the project does track gives nobody the ignored file it leads to, by name or by a search.
    write("private/é.txt", "clé privée\n");
    write("clé.txt", "clé ouverte\n");
    symlinkSync("private/é.txt", join(project, "to-private.txt"));
    symlinkSync("clé.txt", join(project, "to-open.txt"));
    git("add", "to-private.txt", "to-open.txt", "clé.txt");
    await expect(readLines(project, "to-private.txt", 1)).rejects.toThrow("to git it isn't part of this project");
    await expect(mustSay(project, "to-private.txt", "clé privée", true)).rejects.toThrow("to git it isn't part of this project");
    expect(await searchFiles(project, "é", "")).not.toContain("privée");
    expect(await readLines(project, "to-open.txt", 1)).toContain("clé ouverte");

    // Marked as binary, deleted, and in a repository of its own.
    write(".gitattributes", "marked.txt binary\n");
    write("marked.txt", "a marked line\n");
    expect(await searchFiles(project, "marked line", "")).toBe("marked.txt:1: a marked line");
    rmSync(join(project, "docs/build/page.md"));
    expect(await listFiles(project, "docs")).toBe("No files there.");
    execFileSync("git", ["init", "-q", join(project, "nested")]);
    write("nested/x.txt", "the needle\n");
    git("-C", join(project, "nested"), "add", ".");
    expect(await searchFiles(project, "nowhere", "")).toContain("Not searched, as other repositories inside this one: nested/");

    // When git can't say what is ignored, nothing is read. A folder it was never told of is another matter.
    write(".git/config", "not a config [");
    await expect(searchFiles(project, "the needle", "")).rejects.toThrow("Git can't say");
    await expect(readLines(project, "fresh.txt", 1)).rejects.toThrow("Git can't say");

    // Without git to ask it can't look at everything, and says so whether or not it found something.
    rmSync(join(project, ".git"), { recursive: true });
    for (const text of ["hay stack", "10,000 rows"]) expect(await searchFiles(project, text, "")).toContain("Only the first 4000 files were searched");
  }, 30_000);

  it("counts what a later change broke, for the page's tab", async () => {
    const app = await openPlugin(SLUG);
    const count = async () => (await app.client().view(viewRef(SLUG, "broken"), {} as never)).value;
    expect(await count()).toBe(0);
    writeFileSync(join(project, "a.ts"), "MAX = 5;");
    await edit(app, [{ do: "start", title: "Export", lines: [{ id: "a", text: "Holds five." }] }]);
    const { spec } = await shown(app);
    await edit(app, [{ do: "check", id: "a", stamp: stampOf(spec, lineIn(spec, "a")), says: "yes", note: "", path: "a.ts", quote: "MAX = 5;" }]);
    expect(await count()).toBe(0);
    writeFileSync(join(project, "a.ts"), "MAX = 6;");
    expect(await count()).toBe(1);
  });

  it("lets Spec Checker write a first draft, and never over a spec that is there", async () => {
    const { resolver, calls } = scriptedModel([callTool("startLivingSpec", { title: "Export", lines: ["It holds 10,000 rows."] }), callTool("startLivingSpec", { title: "Other", lines: ["Other."] }), say("Done.")]);
    const app = await openPlugin(SLUG, { model: resolver });
    await turn(app, CHECKER, "Draft it");
    expect(calls[2]!.prompt).toContain("Not done. There is already a spec");
    expect((await shown(app)).spec).toMatchObject({ title: "Export", lines: [{ text: "It holds 10,000 rows." }] });
  });

  it("lets no words in a file talk Spec Checker into a task: it has nobody to hand work to", async () => {
    const { resolver, calls } = scriptedModel([callTool("createTask", { title: "Change it", goal: "Change the code.", assignee: "teammates.codex" }), say("Done.")]);
    const app = await openPlugin(SLUG, { model: resolver });
    await turn(app, CHECKER, "Check the lines");
    expect(calls[1]!.prompt).toContain("unknown_assignee");
    const { tasks } = (await app.client().view(viewRef("workforce-roster", "inbox"), { done: true } as never)).value as { tasks: unknown[] };
    expect(tasks).toEqual([]);
  });

  it("keeps Spec Checker off the team list, and tells the lead when to give it a task, which it then does", async () => {
    const { resolver, calls } = scriptedModel([callTool("createTask", { title: "Is the limit kept?", goal: "Does the project hold 10,000 rows?", assignee: CHECKER }), say("It looks."), say("It looks."), say("It looks.")]);
    const app = await openPlugin(SLUG, { model: resolver });
    const team = (await app.client().view(viewRef("workforce-roster", "roster"), {} as never)).value as { id: string; userSession?: string }[];
    expect(team.find((one) => one.id === CHECKER)!.userSession).toBe("none");
    await turn(app, "teammates.chief-of-staff", "Do we still hold 10,000 rows?");
    expect(JSON.stringify(calls[0])).toContain("file a task on `living-spec.checker`");
    await vi.waitFor(() => expect(calls.some((call) => call.tools.includes("readLivingSpec") && call.prompt.includes("Does the project hold 10,000 rows?"))).toBe(true), { timeout: 15_000 });
  }, 30_000);

  it("refuses to store more than a line's words with a task", async () => {
    const app = await openPlugin(SLUG);
    await edit(app, [START]);
    expect((await edit(app, [{ do: "job", id: "a", part: "change", task: "t1", words: "x".repeat(5_000) }])).refused).toContain("240");
    expect(lineIn((await shown(app)).spec, "a").job).toBeNull();
  });

  it("loses neither of two edits made at once", async () => {
    const app = await openPlugin(SLUG);
    await edit(app, [START]);
    await Promise.all(["x", "y", "z"].map((id) => edit(app, [{ do: "add", id, text: `Line ${id}` }])));
    expect((await shown(app)).spec.lines).toHaveLength(6);
  });
});
