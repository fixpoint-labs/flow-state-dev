/** The `knowledge-hub` example plugin's rules, each a promise about what a model or a file can't do to the user's notes. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fileNames, fromInbox, fromMarkdown, toMarkdown, zip } from "../../../plugins/knowledge-hub/ui/files";
import { batchOf, type Capture, EMPTY_DESK, findNotes, isDue, merged, MOST, nearby, planned, type Sorted, withWork, type Work } from "../../../plugins/knowledge-hub/ui/rules";

const capture = (n: number, more: Partial<Capture> = {}): Capture => ({ id: `c${n}`, kind: "thought", text: `Text ${n}`, situation: "", conversation: "", topic: "", by: "you", name: "You", at: n, occurred: null, state: "waiting", notes: [], why: "", sample: false, ...more });
const head = (id: string, title: string, about = "", tags: string[] = [], changed = 0) => ({ id, title, about, tags, changed, type: "topic" as const });
const none: Sorted = { notes: [], aside: [], work: [] };
const placed = (note: number, title: string, captures: number[], related: string[] = []) => ({ note, title, type: "topic", about: "", tags: [], captures, related });

describe("what a model answers", () => {
  let n = 0;
  const plan = (sorted: Partial<Sorted>, heads = [head("a", "Pricing"), head("b", "Kitchens")]) => planned({ ...none, ...sorted }, ["c1", "c2"], ["a"], ["t.writer"], heads, () => `new${(n += 1)}`);

  it("can't name a capture, a note or a teammate that wasn't listed", () => {
    expect(plan({ notes: [placed(7, "Ghost", [9])], aside: [{ capture: 5, why: "" }], work: [{ title: "Do it", goal: "", who: 4, captures: [1] }] })).toEqual({ jobs: [], aside: [], work: [{ title: "Do it", goal: "Do it", who: "", captures: ["c1"] }] });
  });
  it("can't make a second note on a subject that has one, even one it wasn't shown", () => {
    const { jobs } = plan({ notes: [placed(0, "kitchens!", [1]), placed(0, "New", [1]), placed(0, "new", [2], ["Pricing", "Nowhere", "New"])] });
    expect(jobs).toMatchObject([{ note: "b", fresh: false, title: "Kitchens" }, { fresh: true, title: "New", captures: ["c1", "c2"], related: ["a"] }]);
  });
  it("can't set aside what it also filed", () => {
    expect(plan({ notes: [placed(1, "", [1])], aside: [{ capture: 1, why: "No" }, { capture: 2, why: "Small talk" }] }).aside).toEqual([{ capture: "c2", why: "Small talk" }]);
  });
  it("can't drop most of what a note said", () => {
    const before = "Lena keeps the waiting list on paper and wants places to move automatically.";
    const add = [{ text: "She has eighty regulars." }];
    expect(merged(before, `${before} She has eighty regulars.`, add, "2026-12-31")).toContain("regulars.");
    expect(merged(before, "Lena has eighty regulars.", add, "2026-12-31")).toBe(`${before}\n\n## Added 2026-12-31\n\n- She has eighty regulars.`);
    expect(merged("Hi", "", add, "2026-12-31")).toMatch(/^Hi\n\n## Added/);
  });
});

describe("filing", () => {
  it("takes the oldest first, as much as is read together, and never nothing", () => {
    expect(batchOf([capture(2), capture(1), capture(3, { state: "filed" }), capture(4, { sample: true })]).map((one) => one.id)).toEqual(["c1", "c2"]);
    expect(batchOf(Array.from({ length: 60 }, (_, i) => capture(i)))).toHaveLength(MOST.batch);
    expect(batchOf([capture(1, { text: "x".repeat(MOST.letters + 1) }), capture(2)])).toHaveLength(1);
  });
  it("shows the model the notes that share the captures' words, however old they are", () => {
    const many = Array.from({ length: 300 }, (_, i) => head(`n${i}`, `Subject ${i}`, "", [], 1_000 + i));
    const near = nearby([head("old", "Waiting list"), ...many], [capture(1, { text: "The waiting list again" })]);
    expect(near).toHaveLength(MOST.listed);
    expect(near[0]!.id).toBe("old");
  });
  it("is due by the hour or the day, a little early rather than one look late", () => {
    const hour = 3_600_000;
    const due = (auto: "off" | "hourly" | "daily", since: number) => isDue({ ...EMPTY_DESK, auto, ran: 100 * hour }, 100 * hour + since);
    expect([due("off", 99 * hour), due("hourly", hour / 2), due("hourly", hour - 60_000), due("daily", 23 * hour), due("daily", 24 * hour - 60_000)]).toEqual([false, false, true, false, true]);
  });
});

it("finds a note by its title before one that only mentions the word", () => {
  const notes = [{ ...head("a", "Launch"), body: "The pricing is open. Pricing matters." }, { ...head("b", "Pricing"), body: "" }, { ...head("c", "Kitchens"), body: "Two" }];
  expect(findNotes(notes, "what about the pricing?").map((one) => one.id)).toEqual(["b", "a"]);
  expect(findNotes(notes, "the and of")).toEqual([]);
});

it("makes room for new work with what is done, never with what isn't", () => {
  const work = (n: number, state: Work["state"]): Work => ({ id: `w${n}`, title: `Work ${n}`, goal: "", who: "", captures: [], at: n, state, task: null, sample: false });
  const full = Array.from({ length: MOST.work }, (_, i) => work(i, i === 0 ? "failed" : i === 1 ? "done" : "handed"));
  const after = withWork(full, [work(900, "open")]);
  expect(after).toHaveLength(MOST.work);
  expect(after.map((one) => one.id)).toEqual(expect.arrayContaining(["w0", "w2", "w900"]));
  expect(() => withWork(after, [work(901, "open")])).toThrow("Finish or remove some first.");
  // The same thing found again is no new work.
  expect(withWork(after, [work(900, "open")])).toHaveLength(MOST.work);
});

describe("files", () => {
  it("bring a note back as it was", () => {
    const note = { title: 'Say "no": a list', type: "decision" as const, about: "Why: it's shorter", tags: ["a b", "c"], body: "# Not the title\n\n---\n\nText", changed: 1_700_000_000_000 };
    expect(fromMarkdown("x.md", toMarkdown(note))).toEqual(note);
  });
  it("take in notes others wrote", () => {
    expect(fromMarkdown("vault/My idea.md", "Just text")).toMatchObject({ title: "My idea", type: "topic", body: "Just text", tags: [] });
    expect(fromMarkdown("a.md", "---\r\ntags:\r\n  - one\r\n  - 'two'\r\ntype: Weird\r\n---\r\n# Heading\r\nBody")).toMatchObject({ title: "Heading", tags: ["one", "two"], type: "topic", body: "Body" });
  });
  it("take in the inbox of the hub before this one, and nothing else", () => {
    const old = { id: "goal/abc", kind: "goal", content: "Ship it", situation: "Planning", conversationId: "conv_1", capturedAt: "2026-07-01T10:00:00.000Z", status: "pending" };
    expect(fromInbox(JSON.stringify({ items: [old], totalPending: 1 }))).toEqual([{ id: "goal/abc", kind: "goal", text: "Ship it", situation: "Planning", at: Date.parse(old.capturedAt) }]);
    expect(() => fromInbox('{"other":1}')).toThrow();
  });
  it("go in a zip that others can open, one for each title", () => {
    expect(fileNames(["A/B", "a b", "..."])).toEqual(["A B.md", "a b 2.md", "Note.md"]);
    const dir = mkdtempSync(join(tmpdir(), "knowledge-hub-zip-"));
    try {
      writeFileSync(join(dir, "notes.zip"), zip([{ name: "Größe.md", text: "€12\n" }, { name: "b.md", text: "" }]));
      const read = "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; sys.stdout.buffer.write(('|'.join(n+'='+z.read(n).decode() for n in z.namelist())).encode())";
      expect(execFileSync("python3", ["-I", "-c", read, join(dir, "notes.zip")], { encoding: "utf8" })).toBe("Größe.md=€12\n|b.md=");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
