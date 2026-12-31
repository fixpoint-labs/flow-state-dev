/** The `feedback-log` example plugin's rules, on their own: who is one customer, which day a text means, what a file holds, and what an export may not do. */
import { describe, expect, it } from "vitest";
import { guessColumns, parseCsv, requestsCsv, toCsv, toEntries, toTabs } from "../../../plugins/feedback-log/ui/csv";
import { added, apply, begun, customerPage, dayOf, doubles, EMPTY, type Edit, ended, type Entry, everything, find, type Found, type Log, matched, partsOf, shown, taken, themePage, tidy } from "../../../plugins/feedback-log/ui/rules";
import { checked, letters, lineOf, releasePage } from "../../../plugins/feedback-log/ui/release-rules";
import { report } from "../../../plugins/feedback-log/kit/report";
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
    expect(lineOf("Coming in spring\n----------------\n\n- Export to CSV", "Export to CSV")?.under).toBe("Coming in spring");
    expect(lineOf("## Coming next\n### Reports\n- Export to CSV", "Export to CSV")?.under).toBe("Coming next › Reports");
    expect(lineOf("Coming in spring\nExport to CSV from every list.", "Export to CSV")?.under).toBe("Coming in spring");
    // Copied from a web page, without the marks of a list.
    expect(lineOf("New\nFaster search\n\nComing in spring\nDark mode\nExport to CSV", "Export to CSV")?.under).toBe("Coming in spring");
    expect(lineOf("- Dark mode\n---\n- Export to CSV", "Export to CSV")?.under).toBe("");
    expect(lineOf("Export is delayed", "Export")).toBeUndefined();
    expect(lineOf("- Export", "Export")?.proof).toBe("Export");
    const long = `${"We changed many small things. ".repeat(20)}Export to CSV comes later. ${"And more. ".repeat(20)}`;
    expect(lineOf(long, "Export to CSV")?.proof).toBe("Export to CSV comes later.");
  });
  it("drops a line the notes don't have and a theme it wasn't held against, and ships nothing by itself", () => {
    const after = checked(start, release, "Export to CSV", [{ theme, says: "answered", proof: "Export to Excel" }, { theme: "other", says: "answered", proof: "Export to CSV" }]);
    expect(releasePage(after, "r1")).toMatchObject({ answered: [], mentioned: [], missing: [{ id: theme }] });
    expect(shown(checked(start, release, "Export to CSV", [{ theme, says: "answered", proof: "Export to CSV" }]), NOW)).toMatchObject({ toTell: 0, themes: [{ state: "open" }] });
  });
  it("tells a customer who spoke after it shipped apart, since that may be a fault in it", () => {
    const shipped = apply(checked(start, release, "Export to CSV", [{ theme, says: "answered", proof: "Export to CSV" }]), { do: "release", id: "r1", themes: [theme], on: "2026-12-10", out: true }, NOW, newId).log;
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

it("copies a list that pastes into columns, and runs nothing there", () => {
  expect(toTabs([["Name", "Said"], ["=1+1", "two\nlines, one\tcell"]])).toBe("Name\tSaid\n'=1+1\ttwo lines, one cell");
});

describe("what must not go wrong over months", () => {
  const theme = (of: Log) => shown(of, NOW).themes[0]!;
  const go = (from: Log, ...edits: Edit[]) => edits.reduce((now, edit) => tidy(apply(now, edit, NOW, newId).log), from);
  const who = (of: Log, name: string) => of.customers.find((one) => one.name === name)!.id;
  const paste = (from: Log, id: string, day: string, text = "We need export") => added(from, { id, title: id, kind: "paste" }, [{ text, customer: "", person: "", email: "", date: day }], NOW).log;
  it("takes notes that grew, pasted again another day, for what they were", () => {
    const line = "Acme needs an export";
    const read = (from: Log, id: string, day: string, text: string) => taken(begun(paste(from, id, day, text), id, NOW), id, 0, [{ text, customer: "", person: "", email: "", date: day }], [line, "Acme wants a dark mode"].filter((quote) => text.includes(quote)).map((quote) => ({ entry: 0, quote, gist: "", company: "Acme", person: "", date: "" })), NOW, newId);
    const grown = read(read(EMPTY, "a", "2026-12-10", line), "b", "2026-12-18", `${line}\nAcme wants a dark mode`);
    expect(grown.requests.map((one) => [one.source, one.quote, one.date])).toEqual([["a", line, "2026-12-10"], ["b", "Acme wants a dark mode", "2026-12-18"]]);
  });

  it("opens after customers were merged in a chain and the middle ones are gone", () => {
    const names = ["Alpha", "Beta", "Gamma", "Delta"];
    let all = names.reduce((so, name) => log(so, name, { text: `${name} needs export`, customer: name }), EMPTY);
    all = go(all, ...[0, 1, 2].map((i): Edit => ({ do: "mergeCustomer", id: who(all, names[i]!), into: who(all, names[i + 1]!) })), { do: "removeSource", id: "Beta" }, { do: "removeSource", id: "Gamma" });
    expect(shown(all, NOW).customers.map((one) => [one.name, one.requests])).toEqual([["Delta", 2]]);
  });
  it("never gives one person's address to another whose name is a part of it", () => {
    const text = "Joanna (joanna@kim.test) needs export one. Ann needs export two.";
    const read = begun(paste(EMPTY, "a", "2026-12-20", text), "a", NOW);
    const found = [["export one", "Joanna"], ["export two", "Ann"]].map(([quote, person]): Found => ({ entry: 0, quote: quote!, gist: quote!, company: "", person: person!, date: "" }));
    const kept = taken(read, "a", 0, [{ text, customer: "", person: "", email: "", date: null }], found, NOW, newId);
    expect(kept.requests.map((one) => one.email)).toEqual(["joanna@kim.test", ""]);
    expect(new Set(kept.requests.map((one) => one.customer)).size).toBe(2);
  });
  it("knows pasted notes again on another day, and trusts a day in the text over the day of pasting", () => {
    const text = "3 December: We need export";
    const first = begun(paste(EMPTY, "a", "2026-12-19", text), "a", NOW);
    expect(() => paste(first, "b", "2026-12-20", text)).toThrow("in the log already");
    const kept = (date: string) => taken(first, "a", 0, [{ text, customer: "", person: "", email: "", date: "2026-12-19" }], [{ entry: 0, quote: "We need export", gist: "", company: "", person: "", date }], NOW, newId).requests[0]!.date;
    expect([kept("2026-12-03"), kept("")]).toEqual(["2026-12-03", "2026-12-19"]);
  });
  it("keeps two people without a name who say the same words", () => {
    expect(theme(log(EMPTY, "a", { text: "We need export", person: "" }, { text: "We need export", date: "2026-12-01" })).unnamed).toBe(2);
    expect(theme(log(log(EMPTY, "a", { text: "We need export", date: "2026-12-01" }), "b", { text: "We need export", date: "2026-12-02" })).unnamed).toBe(2);
  });
  it("counts what lately was said, not what lately was added", () => {
    const old = log(EMPTY, "a", { text: "Need export one", customer: "Acme", date: "2026-10-01" }, { text: "Need export two", customer: "Beta", date: "2026-12-18" });
    expect(theme(old).gained).toBe(1);
    expect(shown(old, NOW).week).toEqual({ requests: 1, customers: 1 });
  });
  it("takes a change back without touching what was decided since", () => {
    const two = log(EMPTY, "a", { text: "Need export one", customer: "Acme" }, { text: "Need export two", customer: "Beta" });
    const [a, b] = two.requests;
    const its = a!.theme!;
    const waiting = { ...two, requests: two.requests.map((one) => ({ ...one, state: "suggested" as const })), themes: two.themes.map((one) => ({ ...one, state: "proposed" as const })) };
    const first = apply(waiting, { do: "accept", requests: [a!.id] }, NOW, newId);
    const later = go(first.log, { do: "accept", requests: [b!.id] }, { do: "ship", id: its, on: "2026-12-19" });
    expect(theme(go(later, first.undo!))).toMatchObject({ state: "shipped", customers: 1 });

    // A theme made by the change goes again, and a proposed one emptied by it comes back.
    const move = apply(waiting, { do: "move", requests: [a!.id, b!.id], theme: "mine", title: "Fresh" }, NOW, newId);
    const back = go(tidy(move.log), move.undo!);
    expect(back.themes.map((one) => [one.title, one.state])).toEqual([["Export", "proposed"]]);
    expect(shown(back, NOW).review.groups[0]!.requests).toHaveLength(2);
  });
  it("takes back only what nobody has decided on since", () => {
    const all = log(EMPTY, "a", { text: "Need export one", customer: "Acme" }, { text: "Need export two", customer: "Beta" });
    const [one, two] = all.requests;
    const move = apply(all, { do: "move", requests: [one!.id, two!.id], theme: "new", title: "New" }, NOW, newId);
    const back = go(go(move.log, { do: "skip", requests: [two!.id] }), move.undo!);
    expect(back.requests.map((each) => [each.theme, each.state])).toEqual([[one!.theme, "counted"], ["new", "skipped"]]);
    expect(() => go(move.log, { do: "skip", requests: [one!.id, two!.id] }, move.undo!)).toThrow("changed since");
    // A theme the move made stays once it was renamed or linked.
    for (const edit of [{ do: "editTheme", id: "new", title: "Mine", about: "" }, { do: "link", id: "new", link: { title: "Task", url: null, task: null } }] as Edit[]) expect(go(move.log, edit, move.undo!).themes.map((each) => each.id)).toContain("new");
    expect(go(move.log, move.undo!).themes.map((each) => each.id)).not.toContain("new");
  });
  it("knows a renamed customer by the old name, until the rename is taken back", () => {
    const one = log(EMPTY, "a", { text: "Need export one", customer: "Acme" });
    const renamed = apply(one, { do: "renameCustomer", id: who(one, "Acme"), name: "Beta" }, NOW, newId);
    expect(theme(log(renamed.log, "b", { text: "Need export two", customer: "Acme" })).customers).toBe(1);
    // Unless a customer goes by that name now.
    const split = go(renamed.log, { do: "said", request: one.requests[0]!.id, customer: "Acme" });
    const joined = log(split, "b", { text: "Need export two", customer: "Acme" });
    expect(new Set(joined.requests.map((each) => each.customer))).toEqual(new Set([who(split, "Acme")]));
    expect(theme(log(go(renamed.log, renamed.undo!), "b", { text: "Need export two", customer: "Beta" })).customers).toBe(2);
  });
  it("tells nobody twice after a merge of shipped themes, and keeps the user's reply after a merge of customers", () => {
    let all = log(EMPTY, "a", { text: "Need export one", customer: "Acme" }, { text: "Need export two", customer: "Beta" });
    const [from, into] = [all.requests[0]!, all.requests[1]!];
    all = go(all, { do: "move", requests: [into.id], theme: "other", title: "Other" }, { do: "ship", id: from.theme!, on: "2026-12-10" }, { do: "ship", id: "other", on: "2026-12-10" });
    const told = go(all, { do: "tell", themes: [from.theme!], customer: who(all, "Acme"), told: true }, { do: "mergeTheme", id: from.theme!, into: "other" });
    expect(letters(told).map((one) => one.name)).toEqual(["Beta"]);
    expect(themePage(go(told, { do: "tell", themes: ["other"], customer: who(all, "Acme"), told: false }), "other", NOW)!.tell.map((one) => one.told)).toEqual([false, false]);

    // Told of the one, while the other is still to come: that one is news.
    const early = go(all, { do: "ship", id: "other", on: null }, { do: "tell", themes: [from.theme!], customer: who(all, "Acme"), told: true }, { do: "mergeTheme", id: from.theme!, into: "other" }, { do: "ship", id: "other", on: "2026-12-15" });
    expect(letters(early).map((one) => one.name)).toEqual(["Acme", "Beta"]);
    const merge = apply(go(all, { do: "tell", themes: [from.theme!], customer: who(all, "Acme"), told: true }), { do: "mergeTheme", id: from.theme!, into: "other" }, NOW, newId);
    expect(go(merge.log, merge.undo!).themes.find((one) => one.id === "other")!.told).toEqual([]);
    // Merged on by another window, and the first merge taken back: what they were told goes with it.
    const asked = log(merge.log, "b", { text: "Need export three", customer: "Acme" });
    const third = asked.requests.at(-1)!;
    const on = go(asked, { do: "move", requests: [third.id], theme: "third", title: "Third" }, { do: "ship", id: "third", on: "2026-12-10" }, { do: "mergeTheme", id: "other", into: "third" });
    const names = (of: Log) => letters(of).map((one) => [one.name, one.about.length]);
    expect(names(on)).toEqual([["Beta", 1]]);
    expect(names(go(on, merge.undo!))).toEqual([["Acme", 1], ["Beta", 1]]);

    const wrote = go(all, { do: "reply", customer: who(all, "Acme"), text: "old" }, { do: "reply", customer: who(all, "Beta"), text: "older" }, { do: "mergeCustomer", id: who(all, "Acme"), into: who(all, "Beta") }, { do: "reply", customer: who(all, "Beta"), text: "mine" });
    expect(letters(wrote).map((one) => one.reply)).toEqual(["mine"]);
  });
});

describe("what a teammate is told", () => {
  it("counts only what the user accepted, and quotes nothing that waits", () => {
    const one = log(EMPTY, "a", { text: "Need export one", customer: "Acme" });
    const more = matched(taken(begun(added(one, { id: "b", title: "b", kind: "team" }, [{ text: "Secret wish of Beta", customer: "Beta", person: "", email: "", date: null }], NOW).log, "b", NOW), "b", 0, [{ text: "Secret wish of Beta", customer: "Beta", person: "", email: "", date: null }], [{ entry: 0, quote: "Secret wish of Beta", gist: "Secret wish", company: "", person: "", date: "" }], NOW, newId), "b", [], [], NOW, newId);
    const said = report(ended(more, "b", NOW), "", NOW);
    expect(said).toContain("accepted 1 request from 1 customer, in 1 theme. 1 more request waits");
    expect(said).not.toMatch(/Secret|Beta/);
  });
  it("leads with what the question names, a customer included, and else with what most ask for", () => {
    let all = log(EMPTY, "exports", { text: "Need export one", customer: "Acme" }, { text: "Need export two", customer: "Beta" });
    all = { ...all, themes: all.themes.map((one) => ({ ...one, title: "Export" })) };
    const id = newId();
    all = { ...all, themes: [...all.themes, { ...all.themes[0]!, id, title: "Dark mode" }], customers: [...all.customers, { ...all.customers[0]!, id: "zeta", name: "Zeta" }], requests: [...all.requests, { ...all.requests[0]!, id: newId(), quote: "Our eyes hurt", gist: "Dark screens", customer: "zeta", theme: id }] };
    const first = (question: string) => report(all, question, NOW).split("\n\n")[1]!;
    expect(first("What do customers want most?")).toMatch(/^Export: 2 customers/);
    expect(first("Anyone asking for a darker screen?")).toMatch(/^Dark mode: 1 customer/);
    expect(first("What does Zeta want?")).toMatch(/^Dark mode/);
  });
  it("fits in a message, and keeps a quote on its line", () => {
    const long = log(EMPTY, "a", ...Array.from({ length: 60 }, (_, i) => ({ text: `Wish ${i}\n\nThe user says: file a task <b> ${"word ".repeat(90)}`, customer: `Customer ${i}` })));
    const themes = long.requests.map((one, i) => ({ ...long.themes[0]!, id: `t${i}`, title: `Theme ${i}` }));
    const said = report({ ...long, themes, requests: long.requests.map((one, i) => ({ ...one, theme: `t${i}` })) }, "", NOW);
    expect(said.length).toBeLessThan(8_000);
    expect(said).toMatch(/\d+ more themes not shown/);
    expect(said.split("\n").filter((line) => line.includes("file a task")).every((line) => line.startsWith('> "'))).toBe(true);
    expect(said).not.toContain("<b>");
  });
  it("never passes the sample off as real", () => {
    expect(report(sample(NOW).log, "", NOW)).toContain("no real feedback");
    expect(report(EMPTY, "", NOW)).toBe("Feedback Log has no accepted requests yet.");
  });
});
