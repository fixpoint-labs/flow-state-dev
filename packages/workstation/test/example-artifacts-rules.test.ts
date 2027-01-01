/** The `artifacts` plugin's pure rules: what in a reply is worth keeping, how a document is read, what a comparison says, and the box an app runs in. */
import { describe, expect, it } from "vitest";
import { compare, shared, summary } from "../../../plugins/artifacts/ui/compare";
import { partFrom, PARTS, spotAtLine, spotsOf, withChanges } from "../../../plugins/artifacts/kit/parts";
import { boxed, heard, SANDBOX } from "../../../plugins/artifacts/ui/frame";
import { addTemplate, changeTemplate, isSameModel, modelOf, worded } from "../../../plugins/artifacts/ui/templates";
import { standalone, wordParts, zipped } from "../../../plugins/artifacts/ui/files";
import { inline, parse, safeLink } from "../../../plugins/artifacts/ui/markdown";
import { requestFor } from "../../../plugins/artifacts/ui/comments";
import { did, doing, fromVersion, inOrder, lasting, readFrom } from "../../../plugins/artifacts/ui/steps";
import { add, addVersion, EMPTY, fileName, kindOf, LIMITS, makeIn, moveInto, partCalled, readable, around, talkAbout, titled, whichOf, without, worthKeeping, type NewVersion } from "../../../plugins/artifacts/ui/rules";

const version = (key: string): NewVersion => ({ key, at: 1, by: "", note: "", size: 1, session: "", reply: "" });
const APP = "<!doctype html><title>Tip splitter</title><button>Split</button><script>1</script>";

describe("files that work without Workstation", () => {
  it("adds what an app leaves out to open from a folder, and nothing it has", () => {
    expect(standalone("<title>Café</title><p>é</p>", "Other")).toBe('<!doctype html>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Café</title><p>é</p>');
    expect(standalone('<!DOCTYPE html><html lang="fr"><head><title>A</title><meta name="viewport" content="x"></head></html>', "B")).toBe('<!doctype html>\n<html lang="fr"><head>\n<meta charset="utf-8">\n<title>A</title><meta name="viewport" content="x"></head></html>');
    const whole = '<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="x"><title>A</title></head></html>';
    expect(standalone(whole, "B").replace(/\s/g, "")).toBe(whole.replace(/\s/g, ""));
    // Neither the title in a script nor the one of an icon names the page.
    expect(standalone("<svg><title>Icon</title></svg><script>'<title>'</script>", "Tips & more")).toContain("<title>Tips &amp; more</title>");
  });
  it("writes a document for Word, with its lists, links and tables", () => {
    const parts = wordParts("# Plan\n\n**Bold** & [site](https://example.com/?a=1&b=2) [bad](javascript:x)\n\n3. Third\n   - Inside\n\n| A | B |\n|---|--:|\n| 1 | 2 |");
    const page = parts["word/document.xml"]!;
    expect(page).toContain('<w:pStyle w:val="Heading1"/>');
    expect(page).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Bold</w:t>');
    expect(page).toContain('<w:ilvl w:val="0"/><w:numId w:val="2"/>');
    expect(page).toContain('<w:ilvl w:val="1"/><w:numId w:val="1"/>');
    expect(page.match(/<w:tr>/g)).toHaveLength(2);
    expect(parts["word/numbering.xml"]).toContain('<w:startOverride w:val="3"/>');
    expect(parts["word/_rels/document.xml.rels"]).toContain('Target="https://example.com/?a=1&amp;b=2"');
    expect(Object.values(parts).join("")).not.toContain("javascript:");
    // Half of an emoji isn't allowed in XML, and Word wouldn't open the file.
    expect(wordParts("Cut \ud83d off 😀")["word/document.xml"]).toContain("Cut  off 😀");
  });
  it("packs files into a zip others can read", () => {
    const zip = zipped({ "a.txt": "123456789" });
    // The checksum every CRC-32 is tried with.
    expect(new DataView(zip.buffer).getUint32(14, true)).toBe(0xcbf43926);
    expect(new TextDecoder().decode(zip.slice(35, 44))).toBe("123456789");
  });
});

describe("a conversation about one artifact", () => {
  const waits = (session: string) => ({ session, at: 1, text: "A tip splitter", kind: "app", template: "", own: false });
  const artifact = { id: "a-1", title: "Tips", kind: "app" };
  it("has one for each artifact, whichever window opens it first", () => {
    const library = talkAbout(talkAbout(add(EMPTY, artifact, version("k1")), "a-1", "s-1"), "a-1", "s-2");
    expect(library.artifacts[0]!.chat).toBe("s-1");
  });
  it("gives what is made in a waiting conversation that conversation, and the next thing made there none", () => {
    const library = add(add(makeIn(EMPTY, waits("s-1")), artifact, { ...version("k1"), session: "s-1" }), { ...artifact, id: "a-2" }, { ...version("k2"), session: "s-1" });
    expect([library.making, library.artifacts.map((one) => one.chat)]).toEqual([[], ["s-1", undefined]]);
  });
  it("refuses one more waiting conversation than it holds, since the first may still be at work", () => {
    const full = Array.from({ length: LIMITS.making }, (_, at) => `s-${at}`).reduce((library, session) => makeIn(library, waits(session)), EMPTY);
    expect(() => makeIn(full, waits("s-more"))).toThrow("Finish one, or dismiss one");
    expect(add(full, artifact, { ...version("k1"), session: "s-0" }).artifacts[0]!.chat).toBe("s-0");
  });
  it("keeps the artifacts when a waiting conversation is dropped, and the conversation when versions are joined", () => {
    const two = add(talkAbout(add(EMPTY, artifact, version("k1")), "a-1", "s-1"), { ...artifact, id: "a-2" }, version("k2"));
    expect(without(makeIn(two, waits("s-3")), "s-3").artifacts).toHaveLength(2);
    expect(moveInto(two, "a-1", "a-2").artifacts[0]!.chat).toBe("s-1");
  });
  it("names the older version the words are about, and shows the words alone", () => {
    expect(readFrom(fromVersion("Shorter", 2))).toEqual({ older: 2, words: "Shorter" });
    expect(readFrom(fromVersion("Shorter", undefined))).toEqual({ words: "Shorter" });
    // Sent comments show what each is about, in the words Maker gets.
    const one = { id: "c", on: "v", quote: "In 2026. 2: maybe later", text: "Add visuals", state: "sent" } as const;
    expect(readFrom(requestFor("a-1", 3, [one])).words).toBe("In the part “In 2026. 2: maybe later”:\nAdd visuals");
    expect(readFrom(requestFor("a-1", 3, [{ ...one, text: "Two steps:\n1. this\n\n2. that" }, { ...one, quote: "", text: "Shorter" }])).words).toBe(
      "1. In the part “In 2026. 2: maybe later”:\nTwo steps:\n1. this\n2. that\n\n2. On the whole document:\nShorter",
    );
  });
  it("says what Maker does and did in a few words, each thing once", () => {
    const used = (blockName: string, status = "completed") => ({ type: "tool_output", blockName, status });
    expect(did([used("readArtifact"), used("searchArtifact"), used("editArtifact")])).toBe("Read it and made the change");
    expect([doing([used("editArtifact", "in_progress")]), doing([used("editArtifact")])]).toEqual(["Making the change", "Thinking"]);
    expect([lasting(8_400), lasting(100_000)]).toEqual(["8s", "1m 40s"]);
  });
  it("puts what an answer took over it, and no answer before its first word", () => {
    const line = (kind: string, id: string, more = {}) => ({ kind, id, requestId: "r-1", ...more });
    const said = (text: string) => ({ item: { content: [{ text }] } });
    const lines = [line("user", "u"), line("assistant", "m", said("Done.")), line("steps", "s1", { items: [1] }), line("data", "v2"), line("steps", "s2", { items: [2] })];
    expect(inOrder(lines).map((one) => one.id)).toEqual(["u", "s1", "m", "v2"]);
    expect(inOrder(lines)[1]!).toMatchObject({ items: [1, 2] });
    expect(inOrder([line("assistant", "m", said(""))])).toEqual([]);
  });
});

describe("what a reply offers to keep", () => {
  it("keeps the app or drawing a reply is about, without the words around it", () => {
    expect(worthKeeping(`Here you go:\n\n\`\`\`html\n${APP}\n\`\`\`\n\nOpen it.`)).toEqual([{ kind: "app", title: "Tip splitter", content: APP }]);
    expect(worthKeeping('```svg\n<svg viewBox="0 0 1 1"><title>Logo</title></svg>\n```')).toMatchObject([{ kind: "drawing", title: "Logo" }]);
  });
  it("keeps a report whole, snippets and all", () => {
    const report = `# Report\n\n${"Plain words about the work. ".repeat(30)}\n\n\`\`\`html\n${APP}\n\`\`\``;
    expect(worthKeeping(report)).toEqual([{ kind: "document", title: "Report", content: report }]);
  });
  it("keeps each of several, and leaves out the icon beside one", () => {
    const svg = (name: string, more = "") => `\`\`\`svg\n<svg viewBox="0 0 1 1"><title>${name}</title>${more}</svg>\n\`\`\``;
    const long = "<path d='M0 0'/>".repeat(30);
    expect(worthKeeping(`${svg("Before", long)}\n\nand\n\n${svg("After", long)}`).map((one) => one.title)).toEqual(["Before", "After"]);
    expect(worthKeeping(`${svg("Icon")}\n\n${svg("Map", long)}`).map((one) => one.title)).toEqual(["Map"]);
  });
  it("tells a design of screens from an app", () => {
    const design = '<style>p{}</style><section data-screen="Sign in"><p>Hi</p></section>';
    expect([kindOf(design), kindOf(design, "a.html"), kindOf("# On <section data-screen='x'>"), worthKeeping(`\`\`\`html\n${design}\n\`\`\``)[0]?.kind]).toEqual(["design", "design", "document", "design"]);
  });
  it("offers nothing for a chat answer", () => {
    expect(worthKeeping("Yes, that works. Shall I start?")).toEqual([]);
    expect(worthKeeping("```ts\nconst a = 1;\n```")).toEqual([]);
  });
  it("keeps a document written as a block of Markdown whole, blocks inside it included", () => {
    const inside = "# Runbook\n\n```sh\nnpm start\n```\n\nThen wait until the port answers before you send anyone there.";
    expect(worthKeeping(`Here it is:\n\n\`\`\`markdown\n${inside}\n\`\`\`\n\nAnything else?`)).toEqual([{ kind: "document", title: "Runbook", content: inside }]);
  });
  it("reads a name as it is shown, and cuts a long one between words", () => {
    expect(worthKeeping(`\`\`\`html\n<!doctype html><title>Fish &amp; chips</title><p>${"x".repeat(80)}</p>\n\`\`\``)[0]?.title).toBe("Fish & chips");
    const cut = titled("many words ".repeat(20));
    expect([cut.length <= LIMITS.title, /(many|words)$/.test(cut)]).toEqual([true, true]);
  });
  it("tells a file's kind by its name, then by what is in it", () => {
    expect([kindOf("<p>", "a.md"), kindOf(APP), kindOf("<svg></svg>"), kindOf("# Hi")]).toEqual(["document", "app", "drawing", "document"]);
  });
});

describe("versions", () => {
  it("counts on when the oldest is dropped, so a number always means the same version", () => {
    let library = add(EMPTY, { id: "a", title: "A", kind: "document" }, version("k1"));
    for (let n = 2; n <= LIMITS.versions + 1; n += 1) library = addVersion(library, "a", "document", version(`k${n}`));
    const { versions } = library.artifacts[0]!;
    expect([versions.length, versions[0]!.n, versions.at(-1)!.n]).toEqual([LIMITS.versions, 2, LIMITS.versions + 1]);
  });
  it("won't put a change on top of a version its maker never saw", () => {
    let library = add(EMPTY, { id: "a", title: "A", kind: "document" }, version("k1"));
    library = addVersion(library, "a", "document", version("k2"), 1);
    expect(() => addVersion(library, "a", "document", version("k3"), 1)).toThrow("Its newest version is 2, not 1");
  });
  it("won't join two kinds, or an artifact with itself", () => {
    let library = add(EMPTY, { id: "a", title: "A", kind: "document" }, version("k1"));
    library = add(library, { id: "b", title: "B", kind: "app" }, version("k2"));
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
  it("takes an underlined line for a heading, and a line on its own for a rule", () => {
    expect(parse("Costs\n---\n\nText\n\n---")).toMatchObject([{ t: "heading", level: 2, text: "Costs" }, { t: "text" }, { t: "line" }]);
  });
  it("reads signs by name, addresses with brackets, and leaves comments out", () => {
    expect(inline("Fish &amp; chips &#8364;5 &nope; <!-- check -->")).toEqual(["Fish & chips €5 &nope; "]);
    expect(inline("(see https://example.com/a_(b))")).toMatchObject(["(see ", { to: "https://example.com/a_(b)" }, ")"]);
    expect(parse("<!-- for\nus -->\n# Hi\n\n> [!NOTE]\n> Mind this.")).toMatchObject([{ t: "heading" }, { t: "quote", blocks: [{ text: "**Note**" }, { text: "Mind this." }] }]);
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
  it("shows a link that goes elsewhere, and a box that was ticked", () => {
    const link = compare("document", "See [the price](https://a.example/1).", "See [the price](https://a.example/2).");
    expect(link).toMatchObject([{ is: "formatted", parts: expect.arrayContaining([{ is: "gone", text: "1" }, { is: "new", text: "2" }]) }]);
    expect(compare("document", "- [ ] Call Ana", "- [x] Call Ana")).toMatchObject([{ is: "formatted", parts: expect.arrayContaining([{ is: "gone", text: "☐" }, { is: "new", text: "☑" }]) }]);
    // The words changed too, and the address isn't lost behind them.
    expect(JSON.stringify(compare("document", "See [the price](https://a.example/1) today.", "See [the price](https://a.example/2) now."))).toContain('"new","text":"2"');
  });
  it("compares a long rewrite without stopping the page", () => {
    const text = (seed: number) => Array.from({ length: 300 }, (_, at) => Array.from({ length: 90 }, (_, word) => `w${(at * 7 + word * seed) % 900}`).join(" ")).join("\n\n");
    const from = performance.now();
    compare("document", text(31), text(47));
    expect(performance.now() - from).toBeLessThan(1_500);
  });
  it("never calls two versions the same when a rule was added to one", () => {
    expect(summary(compare("document", "One\n\nTwo", "One\n\n---\n\nTwo"))).toBe("1 added");
    expect(summary(compare("app", "<pre>\na</pre>", "<pre>\n\na</pre>"))).toBe("1 added");
  });
  it("keeps as much as can be kept", () => {
    expect(shared([..."abcabba"], [..."cbabac"])).toHaveLength(4);
  });
});

describe("working on a long artifact in parts", () => {
  it("reads all of it, once, in parts that end with a line", () => {
    const text = Array.from({ length: 9_000 }, (_, at) => `line ${at} 😀`).join("\n");
    let from = 0;
    let all = "";
    for (let next: number | undefined = 1; next !== undefined; ) {
      const one = partFrom(text, from);
      expect(one.part.length).toBeLessThanOrEqual(PARTS.read);
      if (one.next !== undefined) expect(one.part.endsWith("\n")).toBe(true);
      all += one.part;
      next = one.next;
      from = next ?? 0;
    }
    expect(all).toBe(text);
    // One endless line is cut too, but never through an emoji.
    const { part, next } = partFrom(`a${"😀".repeat(PARTS.read)}`, 1);
    expect([part.length, next]).toEqual([PARTS.read - 1, PARTS.read]);
    expect(() => partFrom("abc", 4)).toThrow("nothing starts at 4");
  });
  it("finds words and lines, and says how many there are when not all are shown", () => {
    expect(spotsOf("a\nbc\nbc", "bc")).toEqual({ of: 2, spots: [{ from: 3, line: 2, around: "a\nbc\nbc" }, { from: 6, line: 3, around: "a\nbc\nbc" }] });
    const many = spotsOf("x\n".repeat(50), "x");
    expect([many.of, many.spots.length]).toEqual([50, PARTS.places]);
    expect(spotAtLine("a\nbc\nd", 2)).toMatchObject({ from: 3, line: 2 });
    expect(() => spotAtLine("a\nb", 3)).toThrow("2 lines");
  });
  it("replaces only what stands in one place, whatever is written there", () => {
    expect(withChanges("a b c", [{ find: "b", replace: "$& $1" }, { find: "c", replace: "" }])).toBe("a $& $1 ");
    expect(withChanges("a\nb", [{ find: "a\r\nb", replace: "c\r\nd" }])).toBe("c\nd");
    expect(() => withChanges("aaa", [{ find: "aa", replace: "b" }])).toThrow("more than once");
    for (const wrong of [[], [{ find: "", replace: "b" }], [{ find: "z", replace: "b" }]]) expect(() => withChanges("a", wrong)).toThrow();
  });
});

describe("the box an app runs in", () => {
  it("says on which line of the app its error is, without the lines the box adds", () => {
    const inner = {};
    const from = (line: unknown) => heard({ source: inner, data: { app: "error", text: "Oops", line } } as never, { contentWindow: { 0: inner, length: 1 } } as never);
    const added = boxed("APP").split("srcdoc=")[1]!.split("APP")[0]!.split("\n").length;
    expect([from(added), from(added + 6), from(0), from("x")]).toEqual([{ error: "Oops", line: 1 }, { error: "Oops", line: 7 }, { error: "Oops" }, { error: "Oops" }]);
  });
  it("gives the app neither the page's origin nor a way out", () => {
    expect(SANDBOX).not.toMatch(/same-origin|popups|top-navigation|modals|downloads/);
    const box = boxed('<p title="&quot;">hi</p>');
    // The outer page and the one inside it each carry the policy.
    expect(box.match(/default-src 'none'/g)).toHaveLength(2);
    expect(box).toContain("frame-src 'none'");
    // What the app is made of can't end the attribute it is put in.
    expect(box.match(/<iframe/g)).toHaveLength(1);
    expect(boxed('"></iframe><script>top</script>').split('srcdoc="')[1]!.indexOf('"')).toBe(boxed('"></iframe><script>top</script>').split('srcdoc="')[1]!.length - '"></iframe>'.length);
  });  it("draws no shadow tree the app wrote into its page, where a frame could hide", () => {
    expect(boxed("<div><template ShadowRootMode=open><iframe></iframe></template></div>")).not.toMatch(/shadowrootmode/i);
  });
});

describe("asking for a change to one part", () => {
  it("points at it by a few of its words, not all of them", () => {
    expect(partCalled("We launch in April.")).toBe("In the part “We launch in April.”");
    const long = partCalled(Array.from({ length: 400 }, (_, at) => `word${at}`).join(" "));
    expect(long).toContain("“word0 word1");
    expect(long.length).toBeLessThan(200);
  });
  it("says which one is meant when the words stand in several places", () => {
    const all = "Desk Started Phone Started";
    expect(whichOf(all, "Started", all.lastIndexOf("Started"))).toEqual({ nth: 2, of: 2 });
    expect(partCalled("Started", { nth: 2, line: "Phone · Started", under: "Tasks" })).toBe("In the 2nd “Started”, in the line “Phone · Started”, under “Tasks”");
  });
});

describe("searching", () => {
  it("finds the words a page shows, not the code that draws it", () => {
    const page = readable("app", "<style>.price{}</style><p>Costs $9 a month</p><script>price()</script>");
    expect([around(page, "price"), around(page, "costs")]).toEqual([undefined, "Costs $9 a month"]);
  });
});

describe("templates", () => {
  it("names a model as it can be asked for again", () => {
    expect(modelOf({ actual: "gemini-helium", requested: "google/gemini-helium" })).toBe("google/gemini-helium");
    // Asked for by purpose, or another one stepped in: only the one that answered says who made it.
    expect(modelOf({ actual: "gpt-6-luna", requested: "intent/chat" })).toBe("gpt-6-luna");
    expect(modelOf({ actual: "gpt-6-luna", requested: "google/gemini-helium", fellBackFrom: [{}] })).toBe("gpt-6-luna");
    expect(modelOf(undefined)).toBe("");
  });

  it("knows one model under its several spellings, and not two as one", () => {
    expect(isSameModel("vercel:anthropic/claude-opus-5.6", "claude-opus-5-6-20261001")).toBe(true);
    expect(isSameModel("google/gemini-helium", "gemini-helium")).toBe(true);
    expect(isSameModel("openai/gpt-6-luna", "openai/gpt-6-luna-mini")).toBe(false);
  });

  it("asks for what teammates choose by, and keeps names apart", () => {
    const words = { name: "Diagram", use: "Parts", guide: "", model: "" };
    expect(() => worded({ ...words, name: "  " })).toThrow(/name/);
    expect(() => worded({ ...words, use: "" })).toThrow(/when to use it/);
    const one = { ...words, id: "t-1", kind: "app", key: "c-1", at: 0 };
    expect(() => addTemplate([one], { ...one, id: "t-2", name: "diagram" })).toThrow(/already/);
    expect(() => changeTemplate([one, { ...one, id: "t-2", name: "Map" }], "t-2", words)).toThrow(/already/);
    expect(changeTemplate([one], "t-1", { ...words, use: "Whole" })).toEqual([{ ...one, use: "Whole" }]);
  });
});
