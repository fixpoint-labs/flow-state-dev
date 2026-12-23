/** The sample: an invented invoicing product's feedback, put together by the same rules as anyone's. */
import { added, apply, dayAt, EMPTY, ended, begun, type Entry, type Log, matched, partsOf, taken } from "./rules";
import { checked } from "./release-rules";

type Row = readonly [text: string, customer: string, person: string, email: string, daysAgo: number, requests: readonly (readonly [quote: string, gist: string, theme: string])[]];

const THEMES: Readonly<Record<string, readonly [title: string, about: string]>> = {
  csv: ["Export invoices to CSV", "Getting invoices or line items out as a spreadsheet."],
  sso: ["Single sign-on", "Signing in through the company's own identity provider."],
  approve: ["Approval before sending", "A second person checks an invoice before it goes out."],
  slow: ["Slow invoice search", "Finding an old invoice takes too long."],
  remind: ["Automatic payment reminders", "Chasing late payers without doing it by hand."],
  currency: ["Invoices in several currencies", "Billing customers in a currency other than the account's own."],
};

const HELP: readonly Row[] = [
  ["Every month end I copy invoice lines into Excel by hand. Is there any way to get them as a CSV?", "Northwind Bakery", "Lena Fischer", "lena@northwind.example", 64, [["Every month end I copy invoice lines into Excel by hand.", "Export invoice lines to CSV", "csv"]]],
  ["Our IT team won't approve another password. We need to sign in with Okta before we can roll this out.", "Harbor Legal", "Tom Adeyemi", "tom@harborlegal.example", 58, [["We need to sign in with Okta before we can roll this out.", "Sign in with Okta", "sso"]]],
  ["Search takes about 20 seconds when I look for last year's invoices.", "Brightside Dental", "Marta Ruiz", "marta@brightside.example", 55, [["Search takes about 20 seconds when I look for last year's invoices.", "Faster search in old invoices", "slow"]]],
  ["I spend Friday afternoons writing to people who haven't paid. Please remind them for me.", "Kite Studio", "Jonas Berg", "jonas@kitestudio.example", 52, [["I spend Friday afternoons writing to people who haven't paid.", "Send payment reminders automatically", "remind"]]],
  ["An intern sent a client an invoice for 40,000 instead of 4,000. I want to approve anything over 1,000 first.", "Harbor Legal", "Tom Adeyemi", "tom@harborlegal.example", 47, [["I want to approve anything over 1,000 first.", "Approve large invoices before they go out", "approve"]]],
  ["Could reminders go out on day 7 and day 14 by themselves?", "Olive & Oak", "Sam Whitlock", "sam@oliveoak.example", 45, [["Could reminders go out on day 7 and day 14 by themselves?", "Send reminders on set days", "remind"]]],
  ["Our accountant asks for a spreadsheet of all invoices every quarter.", "Kite Studio", "Jonas Berg", "jonas@kitestudio.example", 41, [["Our accountant asks for a spreadsheet of all invoices every quarter.", "Export all invoices as a spreadsheet", "csv"]]],
  ["Searching by client name often times out.", "Fernhill Farms", "Ade Cole", "ade@fernhill.example", 38, [["Searching by client name often times out.", "Fix search timing out", "slow"]]],
  ["We bill in euros and dollars. Right now I keep two accounts for that.", "Olive & Oak", "Sam Whitlock", "sam@oliveoak.example", 35, [["We bill in euros and dollars. Right now I keep two accounts for that.", "Bill in more than one currency", "currency"]]],
];
const CALLS: readonly Row[] = [
  ["The export only gives me totals. I need each line in a CSV for our stock system.", "Fernhill Farms", "Ade Cole", "ade@fernhill.example", 24, [["I need each line in a CSV for our stock system.", "Export every invoice line to CSV", "csv"]]],
  ["Security review says no to tools without SAML.", "Meridian Health", "Priya Shah", "priya@meridianhealth.example", 21, [["Security review says no to tools without SAML.", "Support SAML sign-in", "sso"]]],
  ["We'd love an approve step. And the search is so slow that I keep my own list.", "Meridian Health", "Priya Shah", "priya@meridianhealth.example", 21, [["We'd love an approve step.", "Add an approval step", "approve"], ["the search is so slow that I keep my own list", "Faster invoice search", "slow"]]],
  ["Give me a CSV button and I'm happy.", "Atlas Freight", "Greta Holm", "greta@atlasfreight.example", 17, [["Give me a CSV button and I'm happy.", "Export invoices to CSV", "csv"]]],
  ["Reminders worked until we changed our late fee. Now they show the old one.", "Kite Studio", "Jonas Berg", "jonas@kitestudio.example", 12, [["Reminders worked until we changed our late fee. Now they show the old one.", "Reminders use the current late fee", "remind"]]],
  ["Half our clients pay in pounds. We'd switch plans for that.", "Atlas Freight", "Greta Holm", "greta@atlasfreight.example", 11, [["Half our clients pay in pounds.", "Bill in pounds", "currency"]]],
];
const NOTES: readonly Row[] = [
  [
    `Copperline Tools, call with Dev Patel
Dev exports everything to Excel by screenshot. "If you had a CSV export I'd save a day a month."
They also want Azure AD sign-in before the new year.

Northwind Bakery, call with Lena Fischer
Lena asked again about getting invoice lines out as a file.
New: she wants to put a deposit on an invoice, "half now, half on delivery".

Brightside Dental, call with Marta Ruiz
Happy with the new search. Would like the invoice in Spanish for some patients.`,
    "",
    "",
    "",
    2,
    [
      ["If you had a CSV export I'd save a day a month.", "Export invoices to CSV", "csv"],
      ["They also want Azure AD sign-in before the new year.", "Sign in with Azure AD", "sso"],
      ["Lena asked again about getting invoice lines out as a file.", "Export invoice lines to a file", "csv"],
      ["she wants to put a deposit on an invoice", "Take a deposit on an invoice", "new:Deposits and part payments:Asking for part of an invoice first and the rest later."],
      ["Would like the invoice in Spanish for some patients.", "Send invoices in Spanish", "new:Invoices in other languages:Sending an invoice in the client's own language."],
    ],
  ],
];
/** Who said each request of the notes, as a model reads it from their headings. */
const SPEAKERS = [["Copperline Tools", "Dev Patel"], ["Copperline Tools", "Dev Patel"], ["Northwind Bakery", "Lena Fischer"], ["Northwind Bakery", "Lena Fischer"], ["Brightside Dental", "Marta Ruiz"]] as const;
const NEWEST = `New
- Export any list of invoices to CSV, with a line for every item
- Search finds an old invoice in under a second

Coming in spring
- Sign in with Okta and Azure AD`;
const DAY = 86_400_000;

/** The sample as of `now`, and the text of its sources. */
export function sample(now: number): { log: Log; texts: Record<string, Entry[]> } {
  let made = 0;
  const newId = () => `sample-${(made += 1)}`;
  let log = EMPTY;
  const texts: Record<string, Entry[]> = {};
  const file = (id: string, title: string, kind: "csv" | "paste", rows: readonly Row[], at: number) => {
    const entries = rows.map(([text, customer, person, email, ago]): Entry => ({ text, customer, person, email, date: dayAt(now - ago * DAY) }));
    log = begun(added(log, { id, title, kind }, entries, at).log, id, at);
    texts[id] = entries;
    const themes: string[] = [];
    partsOf(entries).forEach((pieces, part) => {
      const found = pieces.flatMap(({ entry }) => rows[entry]![5].map(([quote, gist, theme], i) => ({ entry, quote, gist, company: rows === NOTES ? SPEAKERS[i]![0] : "", person: rows === NOTES ? SPEAKERS[i]![1] : "", date: "", theme })));
      themes.push(...found.map((one) => one.theme));
      log = taken(log, id, part, entries, found, at, newId);
    });
    const ids = log.requests.filter((one) => one.source === id).map((one) => one.id);
    const groups = [...new Set(themes)].map((theme) => {
      const [title = "", about = ""] = theme.startsWith("new:") ? theme.slice(4).split(":") : THEMES[theme]!;
      return { theme: null, title, about, requests: ids.filter((_, i) => themes[i] === theme) };
    });
    log = ended(matched(log, id, ids, groups, at, newId), id, at);
    return ids;
  };
  const accept = (ids: string[], at: number) => {
    log = apply(log, { do: "accept", requests: ids }, at, newId).log;
  };
  accept(file("sample-help", "Help desk export", "csv", HELP, now - 30 * DAY), now - 30 * DAY);
  accept(file("sample-calls", "Customer calls, last month", "csv", CALLS, now - 10 * DAY), now - 4 * DAY);
  const reminders = log.themes.find((one) => one.title === THEMES.remind![0])!.id;
  log = apply(log, { do: "ship", id: reminders, on: dayAt(now - 14 * DAY) }, now, newId).log;
  log = apply(log, { do: "tell", themes: [reminders], customer: log.customers.find((one) => one.name === "Kite Studio")!.id, told: true }, now, newId).log;
  const theme = (key: string) => log.themes.find((one) => one.title === THEMES[key]![0])!.id;
  const check = (id: string, title: string, daysAgo: number, notes: string, against: readonly string[], claims: Parameters<typeof checked>[3]) => {
    log = checked(log, { id, title, on: dayAt(now - daysAgo * DAY), against }, notes, claims, now);
  };
  check("sample-older", "Version 3.8", 14, "New\n- Reminders: pick the days, and unpaid invoices are chased by themselves", [reminders, theme("sso")], [{ theme: reminders, says: "answered", proof: "unpaid invoices are chased by themselves" }]);
  check("sample-newer", "Version 3.9", 1, NEWEST, [theme("csv"), theme("sso"), theme("slow"), theme("approve"), theme("currency")], [
    { theme: theme("csv"), says: "answered", proof: "Export any list of invoices to CSV" },
    { theme: theme("slow"), says: "answered", proof: "Search finds an old invoice in under a second" },
    { theme: theme("sso"), says: "mentioned", proof: "Sign in with Okta and Azure AD" },
  ]);
  const waits = log.customers.find((one) => one.name === "Olive & Oak")!.id;
  log = apply(log, { do: "reply", customer: waits, text: "Hi Sam,\n\nYou asked whether reminders could go out by themselves.\n\nThey do now: pick the days, and unpaid invoices are chased for you.\n\nThank you for telling us." }, now, newId).log;
  file("sample-notes", "This week's calls", "paste", NOTES, now - DAY);
  return { log: { ...log, sample: true }, texts };
}
