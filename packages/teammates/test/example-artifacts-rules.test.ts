/** The `artifacts` plugin's pure rules: what in a reply is worth keeping, how a document is read, what a comparison says, and the box an app runs in. */
import { describe, expect, it } from "vitest";
import { compare, shared, summary } from "../../../plugins/artifacts/ui/compare";
import { boxed, SANDBOX } from "../../../plugins/artifacts/ui/frame";
import { inline, parse, safeLink } from "../../../plugins/artifacts/ui/markdown";
import { add, addVersion, EMPTY, fileName, kindOf, LIMITS, moveInto, worthKeeping, type NewVersion } from "../../../plugins/artifacts/ui/rules";

const version = (key: string): NewVersion => ({ key, at: 1, by: "", note: "", size: 1, reply: "" });
const APP = "<!doctype html><title>Tip splitter</title><button>Split</button><script>1</script>";

describe("what a reply offers to keep", () => {
  it("keeps the app or drawing a reply is about, without the words around it", () => {
    expect(worthKeeping(`Here you go:\n\n\`\`\`html\n${APP}\n\`\`\`\n\nOpen it.`)).toEqual({ kind: "app", title: "Tip splitter", content: APP });
    expect(worthKeeping('```svg\n<svg viewBox="0 0 1 1"><title>Logo</title></svg>\n```')).toMatchObject({ kind: "drawing", title: "Logo" });
  });
  it("keeps a report whole, snippets and all", () => {
    const report = `# Report\n\n${"Plain words about the work. ".repeat(30)}\n\n\`\`\`html\n${APP}\n\`\`\``;
    expect(worthKeeping(report)).toEqual({ kind: "document", title: "Report", content: report });
  });
  it("offers nothing for a chat answer", () => {
    expect(worthKeeping("Yes, that works. Shall I start?")).toBeUndefined();
    expect(worthKeeping("```ts\nconst a = 1;\n```")).toBeUndefined();
  });
  it("tells a file's kind by its name, then by what is in it", () => {
    expect([kindOf("<p>", "a.md"), kindOf(APP), kindOf("<svg></svg>"), kindOf("# Hi")]).toEqual(["document", "app", "drawing", "document"]);
  });
});

describe("versions", () => {
  it("counts on when the oldest is dropped, so a number always means the same version", () => {
    let library = add(EMPTY, { id: "a", title: "A", kind: "document", session: "" }, version("k1"));
    for (let n = 2; n <= LIMITS.versions + 1; n += 1) library = addVersion(library, "a", "document", version(`k${n}`));
    const { versions } = library.artifacts[0]!;
    expect([versions.length, versions[0]!.n, versions.at(-1)!.n]).toEqual([LIMITS.versions, 2, LIMITS.versions + 1]);
  });
  it("won't join two kinds, or an artifact with itself", () => {
    let library = add(EMPTY, { id: "a", title: "A", kind: "document", session: "" }, version("k1"));
    library = add(library, { id: "b", title: "B", kind: "app", session: "" }, version("k2"));
    expect(() => moveInto(library, "b", "a")).toThrow("same kind");
    expect(() => moveInto(library, "a", "a")).toThrow("another artifact");
  });
  it("names a file for its title and version", () => {
    expect([fileName("Q3 plan: Zürich / final", 2, "md"), fileName("…", 1, "svg")]).toEqual(["q3-plan-zu-rich-final-v2.md", "artifact-v1.svg"]);
  });
});

describe("reading a document", () => {
  it("never turns what is written into HTML or a link that runs", () => {
    expect(parse("<script>alert(1)</script>")).toEqual([{ t: "text", text: "<script>alert(1)</script>" }]);
    expect(safeLink("javascript:alert(1)")).toBeUndefined();
    expect(JSON.stringify(inline("[a](javascript:alert) [b](https://example.com)"))).toContain("https://example.com");
  });
  it("reads tables, nested lists and checkboxes", () => {
    expect(parse("| a | b |\n| --- | ---: |\n| 1 | 2 |")).toMatchObject([{ t: "table", head: ["a", "b"], rows: [["1", "2"]] }]);
    expect(parse("- [x] one\n  - two")).toMatchObject([{ t: "list", items: [{ done: true, blocks: [{ t: "text", text: "one" }, { t: "list" }] }] }]);
  });
});

describe("comparing", () => {
  it("marks the words that changed inside a line, and whole lines that came or went", () => {
    const changes = compare("document", "# Plan\n\nLaunch on 14 April.\n\nOld risk entirely.", "# Plan\n\nLaunch on 21 April.\n\nSomething quite different now.");
    expect(summary(changes)).toBe("1 changed, 1 added, 1 removed");
    expect(changes.find((one) => one.is === "changed")).toMatchObject({ parts: expect.arrayContaining([{ is: "gone", text: "14" }, { is: "new", text: "21" }]) });
  });
  it("keeps as much as can be kept", () => {
    expect(shared([..."abcabba"], [..."cbabac"])).toHaveLength(4);
  });
});

describe("the box an app runs in", () => {
  it("gives the app neither the page's origin nor a way out", () => {
    expect(SANDBOX).not.toMatch(/same-origin|popups|top-navigation|modals|downloads/);
    const box = boxed('<p title="&quot;">hi</p>');
    // The outer page and the one inside it each carry the policy.
    expect(box.match(/default-src 'none'/g)).toHaveLength(2);
    expect(box).toContain("frame-src 'none'");
    // What the app is made of can't end the attribute it is put in.
    expect(box.match(/<iframe/g)).toHaveLength(1);
    expect(boxed('"></iframe><script>top</script>').split('srcdoc="')[1]!.indexOf('"')).toBe(boxed('"></iframe><script>top</script>').split('srcdoc="')[1]!.length - '"></iframe>'.length);
  });
});
