/** The `feedback-log` example plugin's rules, on their own: who is one customer, which day a text means, what a file holds, and what an export may not do. */
import { describe, expect, it } from "vitest";
import { guessColumns, parseCsv, requestsCsv, toCsv, toEntries } from "../../../plugins/feedback-log/ui/csv";
import { added, apply, begun, customerPage, dayOf, doubles, EMPTY, type Edit, ended, type Entry, everything, find, type Found, type Log, matched, partsOf, shown, taken, themePage, tidy } from "../../../plugins/feedback-log/ui/rules";
import { checked, letters, lineOf, releasePage } from "../../../plugins/feedback-log/ui/release-rules";
import { sample } from "../../../plugins/feedback-log/ui/sample";

const NOW = Date.UTC(2026, 11, 20, 12);
let made = 0;
const newId = () => `id-${(made += 1)}`;
type Line = Partial<Entry> & { text: string; company?: string; who?: string; said?: string };
/** `lines` read as one source, each whole line one request, all of them accepted in one theme. */
function log(from: Log, id: string, ...lines: Line[]): Log {
  const entries = lines.map(({ text, customer = "", person = "", email = "", date = null }): Entry => ({ text, customer, person, email, date }));
  const found = lines.map(({ text, company = "", who = "", said = "" }, entry): Found => ({ entry, quote: text, gist: text, company, person: who, date: said }));
  let next = begun(added(from, { id, title: id, kind: "csv" }, entries, NOW).log, id, NOW);
  partsOf(entries).forEach((pieces, part) => (next = taken(next, id, part, entries, found.filter((one) => pieces.some((piece) => piece.entry === one.entry)), NOW, newId)));
  const ids = next.requests.filter((one) => one.source === id).map((one) => one.id);
  next = ended(matched(next, id, ids, [{ theme: null, title: "Export", about: "", requests: ids }], NOW, newId), id, NOW);
  return ids.length === 0 ? next : apply(next, { do: "accept", requests: ids }, NOW, newId).log;
}
const names = (of: Log) => shown(of, NOW).customers.map((one) => one.name).sort();

describe("who is one customer", () => {
  it("takes case, punctuation and legal form for nothing, and an email for everything", () => {
    expect(names(log(EMPTY, "a", { text: "Need export one", customer: "Acme, Inc." }, { text: "Need export two", customer: "ACME" }))).toEqual(["Acme, Inc."]);
    expect(names(log(EMPTY, "a", { text: "Need export one", person: "Dana", email: "dana@acme.test" }, { text: "Need export two", person: "D. Lee", email: "Dana@acme.test" }))).toEqual(["Dana"]);
  });
  it("never makes one of two people with the same first name in two sources, and asks instead", () => {
    const two = log(log(EMPTY, "a", { text: "Sam wants an export", who: "Sam" }), "b", { text: "Sam needs an export", who: "Sam" });
    expect(shown(two, NOW).themes[0]!.customers).toBe(2);
    expect(doubles(two).map((one) => one.why)).toEqual(["The same first name"]);
    const [a, b] = two.customers;
    expect(doubles(apply(two, { do: "keepApart", id: a!.id, from: b!.id }, NOW, newId).log)).toEqual([]);
  });
  it("offers two addresses at one company, not two at a mail provider", () => {
    const at = (domain: string) => log(EMPTY, "a", { text: "Need export one", person: "Dana Lee", email: `dana@${domain}` }, { text: "Need export two", person: "Raj Rao", email: `raj@${domain}` });
    expect(doubles(at("acme.test")).map((one) => one.why)).toEqual(["Both write from acme.test"]);
    expect(doubles(at("gmail.com"))).toEqual([]);
  });
  it("counts requests without a name apart, and never as customers", () => {
    const [theme] = shown(log(EMPTY, "a", { text: "Need export one", customer: "Acme" }, { text: "Need export two" }), NOW).themes;
    expect(theme).toMatchObject({ customers: 1, requests: 2, unnamed: 1 });
  });
  it("merges two customers into one count, and splits them again", () => {
    const two = log(EMPTY, "a", { text: "Need export one", customer: "Acme" }, { text: "Need export two", customer: "Acme Labs" });
    const [acme, labs] = two.customers;
    const { log: one, undo } = apply(two, { do: "mergeCustomer", id: labs!.id, into: acme!.id }, NOW, newId);
    expect(shown(one, NOW).themes[0]!.customers).toBe(1);
    expect(customerPage(one, acme!.id)!.requests).toHaveLength(2);
    expect(shown(tidy(apply(one, undo!, NOW, newId).log), NOW).themes[0]!.customers).toBe(2);
  });
});

describe("when it was said", () => {
  it("reads a day only when it can be only one", () => {
    expect(["2026-12-01T23:30:00Z", "Dec 1, 2026", "1 December 2026", "25/12/2026", "12/25/2026", "03/04/2026", "2026-02-30", "soon"].map((text) => dayOf(text))).toEqual(["2026-12-01", "2026-12-01", "2026-12-01", "2026-12-25", "2026-12-25", null, null, null]);
  });
  it("lets one clear date in a file settle the others", () => {
    const days = (...dates: string[]) => toEntries([["text", "date"], ...dates.map((date) => ["x", date])], { text: 0, date: 1, customer: -1, person: -1, email: -1 }).map((one) => one.date);
    expect(days("03/04/2026", "25/04/2026")).toEqual(["2026-04-03", "2026-04-25"]);
    expect(days("03/04/2026", "04/25/2026")).toEqual(["2026-03-04", "2026-04-25"]);
    expect(days("03/04/2026", "05/04/2026")).toEqual([null, null]);
  });
  it("keeps what has no day out of the last 30 days, and says how many", () => {
    const [theme] = shown(log(EMPTY, "a", { text: "Need export one", customer: "A", date: "2026-12-10" }, { text: "Need export two", customer: "B", date: "2026-10-01" }, { text: "Need export three", customer: "C" }), NOW).themes;
    expect(theme).toMatchObject({ customers: 3, recent: 1, undated: 1, last: "2026-12-10" });
  });
  it("takes a day from a model only when the text has it and it has been", () => {
    const date = (text: string, said: string) => log(EMPTY, "a", { text, said }).requests[0]!.date;
    expect(date("On 12 December they asked for export", "2026-12-12")).toBe("2026-12-12");
    expect(date("They asked for an export", "2026-12-12")).toBeNull();
    expect(date("They want export by 31 December", "2026-12-31")).toBeNull();
  });
});

it("finds words again that a model saw with its brackets swapped", () => {
  expect(find("Totals < 100 are wrong", "Totals ‹ 100 are wrong")).toEqual({ start: 0, end: 22 });
});

describe("what a release answers", () => {
  const start = log(EMPTY, "a", { text: "Need export one", customer: "Acme", date: "2026-12-01" }, { text: "Need export two", customer: "Beta", date: "2026-12-15" });
  const theme = start.themes[0]!.id;
  const release = { id: "r1", title: "4.2", on: "2026-12-10", against: [theme] };

  it("shows the whole line and its heading, where a plan can't hide", () => {
    expect(lineOf("# New\n- Dark mode\n\n# Coming next\n- **Export** lists to CSV, planned for spring", "export lists to CSV")).toEqual({ proof: "Export lists to CSV, planned for spring", under: "Coming next" });
    expect(lineOf("Later this year:\n* Export to CSV", "Export to CSV")?.under).toBe("Later this year");
    expect(lineOf("Export is delayed", "Export")).toBeUndefined();
    expect(lineOf("- Export", "Export")?.proof).toBe("Export");
    const long = `${"We changed many small things. ".repeat(20)}Export to CSV comes later. ${"And more. ".repeat(20)}`;
    expect(lineOf(long, "Export to CSV")?.proof).toBe("Export to CSV comes later.");
  });
  it("drops a line the notes don't have and a theme it wasn't held against, and ships nothing by itself", () => {
    const after = checked(start, release, "Export to CSV", [{ theme, says: "answered", proof: "Export to Excel" }, { theme: "other", says: "answered", proof: "Export to CSV" }], NOW);
    expect(releasePage(after, "r1")).toMatchObject({ answered: [], mentioned: [], missing: [{ id: theme }] });
    expect(shown(checked(start, release, "Export to CSV", [{ theme, says: "answered", proof: "Export to CSV" }], NOW), NOW)).toMatchObject({ toTell: 0, themes: [{ state: "open" }] });
  });
  it("tells a customer who spoke after it shipped apart, since that may be a fault in it", () => {
    const shipped = apply(checked(start, release, "Export to CSV", [{ theme, says: "answered", proof: "Export to CSV" }], NOW), { do: "release", id: "r1", themes: [theme], on: "2026-12-10", out: true }, NOW, newId).log;
    expect(letters(shipped).map((one) => [one.name, one.about[0]!.since, one.about[0]!.proof?.proof])).toEqual([["Acme", null, "Export to CSV"], ["Beta", "Need export two", "Export to CSV"]]);
  });
});

describe("what the user decides", () => {
  const start = log(EMPTY, "a", { text: "Need export one", customer: "Acme", person: "Dana", email: "dana@acme.test", date: "2026-12-01" }, { text: "Need export two", customer: "Beta", date: "2026-12-15" });
  const theme = shown(start, NOW).themes[0]!.id;
  const after = (...edits: Edit[]) => edits.reduce((now, edit) => tidy(apply(now, edit, NOW, newId).log), start);

  it("lists who to tell once it ships, and notices who asks again", () => {
    const shipped = after({ do: "ship", id: theme, on: "2026-12-10" });
    expect(shown(shipped, NOW).themes[0]).toMatchObject({ toTell: 2, again: 1 });
    const acme = themePage(shipped, theme, NOW)!.tell.find((one) => one.name === "Acme")!;
    expect(acme.people).toEqual([{ name: "Dana", email: "dana@acme.test" }]);
    expect(shown(tidy(apply(shipped, { do: "tell", themes: [theme], customer: acme.id, told: true }, NOW, newId).log), NOW).themes[0]!.toTell).toBe(1);
  });
  it("loses no quote when a theme is deleted, and can take that back", () => {
    const { log: gone, undo } = apply(start, { do: "removeTheme", id: theme }, NOW, newId);
    expect(shown(gone, NOW)).toMatchObject({ themes: [], review: { count: 2 } });
    expect(shown(apply(tidy(gone), undo!, NOW, newId).log, NOW).themes[0]!.customers).toBe(2);
  });
  it("makes a new theme for a request, whatever a model suggested", () => {
    const [one] = start.requests;
    const moved = after({ do: "move", requests: [one!.id], theme: "mine", title: "Reports" });
    expect(shown(moved, NOW).themes.map((each) => [each.title, each.customers])).toEqual([["Export", 1], ["Reports", 1]]);
    expect(() => after({ do: "move", requests: [one!.id], theme: "other", title: " export " })).toThrow('There is a theme called "export" already.');
  });
  it("refuses a link that would run", () => {
    expect(() => after({ do: "link", id: theme, link: { title: "x", url: "javascript:alert(1)", task: null } })).toThrow("web address");
  });
});

describe("files", () => {
  it("reads quoted cells, line breaks in them, and other separators", () => {
    expect(parseCsv('\uFEFFcompany,comment\r\n"Acme, Inc.","He said ""export""\nplease"\r\n\r\n')).toEqual([["company", "comment"], ["Acme, Inc.", 'He said "export"\nplease']]);
    expect(parseCsv("a;b\n1,5;2")).toEqual([["a", "b"], ["1,5", "2"]]);
  });
  it("guesses the columns of what support tools export", () => {
    const of = (...heads: string[]) => guessColumns([heads, heads.map((_, i) => "x".repeat(i))]);
    expect(of("Ticket ID", "Created at", "Requester", "Requester email", "Organization", "Description")).toEqual({ date: 1, person: 2, email: 3, customer: 4, text: 5 });
    expect(of("Q1", "Q2").text).toBe(1);
  });
  it("writes no cell that a spreadsheet would run", () => {
    expect(toCsv([["=HYPERLINK(1)", "+1", "@x", "-2", 'say "hi", ok', 7, null]])).toBe(`'=HYPERLINK(1),'+1,'@x,'-2,"say ""hi"", ok",7,`);
    expect(requestsCsv(everything(log(EMPTY, "a", { text: "=1+1 wants export", customer: "Acme" })))).toContain(",'=1+1 wants export,");
  });
});

it("finds words whatever their quote marks and spacing, and only whole ones", () => {
  expect(find("She said: “We’d  use\nit daily”.", "we'd use it daily")).toEqual({ start: 11, end: 29 });
  expect(find("exported", "export")).toBeUndefined();
});
it("reads every character of a long text once", () => {
  const text = Array.from({ length: 900 }, (_, i) => `Line ${i} of the notes.`).join("\n");
  const pieces = partsOf([{ text }, { text: "short" }]).flat();
  expect(pieces.filter((one) => one.entry === 0).map((one) => text.slice(one.start, one.end)).join("")).toBe(text);
});
it("has a sample whose every quote is in its text", () => {
  const { log: of, texts } = sample(NOW);
  const view = shown(of, NOW);
  expect(of.sample).toBe(true);
  for (const one of of.requests) expect(find(texts[one.source]![one.entry]!.text, one.quote)).toBeDefined();
  expect(view.sources.reduce((sum, one) => sum + one.invented + one.repeated, 0)).toBe(0);
  expect(view.themes).toHaveLength(6);
  expect(view.review.count).toBe(5);
});
