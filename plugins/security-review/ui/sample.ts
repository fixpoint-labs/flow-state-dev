/** A made-up project's register. It lives in the page only. */
import type { Compare, Entry, Finding, Project, Register, Seen } from "./rules";

const DAY = 86_400_000;
const AT = Date.now() - 9 * DAY;
const READER = "openai/gpt-6-sol";
const SECOND = "anthropic/claude-sonnet-5-6";
const holds = (why: string) => ({ by: SECOND, says: "holds" as const, why, guard: null });
const make = (n: number, finding: Omit<Finding, "id" | "n" | "at" | "hash" | "mark" | "by" | "route" | "log"> & { by?: string; log?: Entry[] }): Finding => ({ id: `sr-${n}`, n, at: AT, hash: "a", mark: "", by: READER, route: finding.probe, log: [], ...finding });

const BOTH = "It found this too, on its own.";
const FINDINGS: Finding[] = [
  make(1, {
    check: "signin",
    title: "Anyone can list every invoice",
    severity: "high",
    why: "The invoice list answers without checking who is calling. Anyone who knows the address gets every customer’s name and total.",
    steps: ["Start the app and stay signed out.", "Open /api/invoices.", "The full list comes back."],
    fix: "Call requireUser before the query, as api/customers.ts does, and list only that user’s invoices.",
    path: "server/api/invoices.ts",
    quote: 'app.get("/api/invoices", async (req, res) => {\n  res.json(await db.invoices.all());\n});',
    second: holds(BOTH),
    probe: { path: "/api/invoices", param: "" },
    log: [{ do: "tested", at: AT + 3_600_000, hash: "a", changed: false, sent: { request: "GET http://localhost:3000/api/invoices, then GET http://localhost:3000/security-review-nothing-is-here", answer: "200, a list of 48 with id, customer, total, paid", result: "yes", says: "It answered 200 with content and no sign-in.", chosen: false }, read: null }, { do: "decided", at: AT + 3_660_000, is: "real", why: "", hash: "a" }],
  }),
  make(2, {
    check: "unescaped",
    title: "Search puts what you type straight into the page",
    severity: "medium",
    why: "A link with a script in the search box runs that script for whoever opens it, as them.",
    steps: ["Search for a word with a bold tag around it.", "The word shows in bold instead of with its tag."],
    fix: "Escape q with escapeHtml before it goes into the heading.",
    path: "server/pages/search.ts",
    quote: "  return page(`<h1>Results for ${req.query.q}</h1>${list}`);",
    second: holds(BOTH),
    probe: { path: "/search", param: "q" },
    log: [
      { do: "tested", at: AT + 3_700_000, hash: "a", changed: false, sent: { request: "GET http://localhost:3000/search?q=sr%3Csr-check%3E", answer: "200, text/html, 1,204 characters", result: "yes", says: "The made-up tag came back in the page as it was sent.", chosen: false }, read: null },
      { do: "tested", at: AT + 2 * DAY, hash: "b", changed: true, sent: { request: "GET http://localhost:3000/search?q=sr%3Csr-check%3E", answer: "200, text/html, 1,210 characters", result: "no", says: "The made-up tag came back escaped, so a browser shows it as text.", chosen: false }, read: { result: "fixed", says: "The query now goes through escapeHtml.", guard: { path: "server/pages/search.ts", quote: "escapeHtml(req.query.q)" } } },
      { do: "decided", at: AT + 2 * DAY + 60_000, is: "fixed", why: "", hash: "b" },
    ],
  }),
  make(3, {
    check: "redirect",
    title: "Sign-in sends people to any address in the link",
    severity: "medium",
    why: "A real sign-in link can end on a copy of your site that asks for the password again.",
    steps: ["Open /login?next= with another site’s address.", "Sign in.", "You land on that site."],
    fix: "Allow next only when it starts with a single slash.",
    path: "server/pages/login.ts",
    quote: '  res.redirect(String(req.query.next ?? "/"));',
    second: holds("next is used as it comes. Nothing checks the host."),
    probe: { path: "/login/done", param: "next" },
  }),
  make(4, {
    check: "key",
    title: "Stripe live key written in the code",
    severity: "high",
    why: "Anyone who can see the code, or its history, can use this key.",
    steps: ["Open server/billing.ts at line 4."],
    fix: "Read it from the environment, and replace the key itself: it stays in the project’s history.",
    path: "server/billing.ts",
    quote: 'const stripe = new Stripe("[hidden]");',
    by: "",
    second: null,
    probe: null,
  }),
  make(5, {
    check: "sql",
    title: "Customer search builds its query from text",
    severity: "high",
    why: "The search term would be put into the query as text.",
    steps: ["Search for a name with a quote mark in it."],
    fix: "Use a parameter for the term.",
    path: "server/api/customers.ts",
    quote: "  const found = await sql`select * from customers where name like ${term}`;",
    second: { by: SECOND, says: "wrong", why: "sql is a tag that sends each value as a parameter, so the term is never part of the query’s text.", guard: { path: "server/db.ts", quote: 'export const sql = postgres(url);' } },
    probe: null,
  }),
  make(6, {
    check: "crypto",
    title: "Reset links use a guessable number",
    severity: "low",
    why: "Somebody could guess a reset link that is still open.",
    steps: ["Ask for two reset links and compare them."],
    fix: "Make the token with crypto.randomBytes.",
    path: "server/reset.ts",
    quote: "const token = Math.random().toString(36).slice(2);",
    by: SECOND,
    second: { ...holds("The token is the only thing that protects the link."), by: READER },
    probe: null,
    log: [{ do: "decided", at: AT + DAY, is: "accepted", why: "The page is only open to our own office network until March.", hash: "a" }],
  }),
];
/** Who found which, and what the other said when asked. */
const COMPARE: Compare = {
  mine: ["sr-1", "sr-2", "sr-3", "sr-5"],
  theirs: ["sr-1", "sr-2", "sr-6"],
  said: FINDINGS.flatMap(({ id, second }) => (second === null || second.why === BOTH ? [] : [{ id, by: second.by, says: second.says, why: second.why }])),
  missed: [0, 0],
};
export const SAMPLE: { register: Register; seen: Record<string, Seen>; running: boolean } = {
  register: { review: { run: "sample", at: AT, ended: AT + 160_000, reader: READER, second: SECOND, files: 34, done: 34, failed: [], dropped: 1, full: 0, found: 6, note: "The /pricing pages are public. Look hardest at who may see an invoice.", left: ["examples"], compare: COMPARE }, reviews: [], findings: FINDINGS, next: 7, app: "http://localhost:3000", areas: {}, version: 1 },
  seen: {
    "sr-1": { line: 12, hash: "a", guard: null },
    "sr-2": { line: null, hash: "b", guard: true },
    "sr-3": { line: 21, hash: "c", guard: null },
    "sr-4": { line: 4, hash: "a", guard: null },
    "sr-5": { line: 9, hash: "a", guard: null },
    "sr-6": { line: 7, hash: "a", guard: null },
  },
  running: false,
};
export const SAMPLE_MODELS = { reader: READER, second: SECOND };
export const SAMPLE_PROJECT: Project = {
  folder: "lantern-invoices",
  problem: "",
  areas: [
    { path: "examples", files: 9, why: "By its name, an example or a demo", next: { files: 0, chars: 0 }, all: { files: 0, chars: 0 } },
    { path: "server", files: 34, why: "", next: { files: 2, chars: 6_200 }, all: { files: 34, chars: 91_000 } },
  ],
  choices: {},
  narrowed: 0,
  files: 34,
  next: { files: 2, chars: 6_200, requests: 1 },
  all: { files: 34, chars: 91_000, requests: 7 },
  changed: ["server/pages/login.ts", "server/pages/search.ts"],
  unread: [],
  changedCount: 2,
  unreadCount: 0,
  skipped: [{ path: "public/legacy.js", why: "Too long to read." }],
  tests: 11,
  folders: [],
  more: false,
};
