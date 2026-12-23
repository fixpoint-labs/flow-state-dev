/** The sample: a small company's library, one policy, one questionnaire in the middle and one already sent. Invented, and labelled so on every screen. */
import { FRESH, type Item, later, type Library, type Questionnaire, quoteFrom, type Tab, wordingOf } from "../ui/rules";

const POLICY = {
  id: "sample-policy",
  name: "Security policy (sample).md",
  text: `# Security policy

Encryption. Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2 or higher. Keys are held in a managed key service and rotated every 12 months.

Access. Staff sign in with single sign-on and multi-factor authentication. Access to production is granted by role, and managers review it every quarter. Access is removed within one working day when someone leaves.

Backups. Databases are backed up every day and kept for 30 days in a second region. We test restoring from a backup twice a year.

Incidents. The security lead is told of any suspected incident within one hour. Customers whose data is affected are told within 72 hours of the incident being confirmed.

Training. Everyone completes security training in their first week and once a year after that.`,
};
const FORM: readonly (readonly [string, string])[] = [
  ["Data protection", "Is customer data encrypted at rest?"],
  ["Data protection", "Where is customer data hosted?"],
  ["Data protection", "Do you use subprocessors? If so, list them."],
  ["Access", "Do you require multi-factor authentication for all staff?"],
  ["Access", "How quickly do you remove access when someone leaves?"],
  ["Resilience", "How often do you test your backups?"],
  ["Resilience", "How soon would you tell us about a data breach?"],
  ["Assurance", "Do you hold ISO 27001 certification?"],
];

export function sample(now: number, today: string): { library: Library; questionnaires: Questionnaire[]; texts: { id: string; name: string; text: string }[]; originals: Map<string, string[][][]> } {
  const day = 86_400_000;
  const known = (id: string, says: string, choice: "Yes" | "No" | null, answer: string, more: Partial<Library["answers"][number]> = {}): Library["answers"][number] => ({
    id: `sample-${id}`,
    wordings: [wordingOf(says, null)],
    choice,
    answer,
    owner: "Priya, Security",
    source: null,
    reviewBy: later(today, 8),
    version: 1,
    at: now - 120 * day,
    lost: false,
    past: [],
    ...more,
  });
  const words = "Customer data is encrypted at rest with AES-256 and in transit with TLS 1.2 or higher.";
  const library: Library = {
    sample: true,
    owner: "Priya, Security",
    months: 12,
    documents: [{ id: POLICY.id, name: POLICY.name, length: POLICY.text.length, at: now - 90 * day }],
    answers: [
      known("rest", "Is customer data encrypted at rest?", "Yes", "Customer data is encrypted at rest with AES-256.", { source: { doc: POLICY.id, name: POLICY.name, words } }),
      known("hosting", "Where is customer data hosted?", null, "Customer data is hosted in Frankfurt, with backups in Dublin.", {
        owner: "Tom, Platform",
        version: 2,
        at: now - 3 * day,
        past: [{ version: 1, choice: null, answer: "Customer data is hosted in Frankfurt.", at: now - 200 * day }],
      }),
      known("mfa", "Is two-factor authentication mandatory for employees?", "Yes", "Every employee signs in with single sign-on and multi-factor authentication."),
      known("iso", "Are you ISO 27001 certified?", "No", "Not yet. We work to the standard and plan to certify next year.", { owner: "Dana, Legal", reviewBy: later(today, -1) }),
    ],
  };
  const quotes = (text: string) => [quoteFrom(POLICY, text)!];
  const fill: Record<number, Partial<Item>> = {
    0: { status: "ready", by: "library", choice: "Yes", answer: library.answers[0]!.answer, from: { id: "sample-rest", version: 1 } },
    1: { status: "ready", by: "library", answer: library.answers[1]!.answer, from: { id: "sample-hosting", version: 2 } },
    2: { status: "gap", missing: "The names of any subprocessors." },
    3: { status: "match", by: "library", choice: "Yes", answer: library.answers[2]!.answer, from: { id: "sample-mfa", version: 1 } },
    4: { status: "draft", by: "model", answer: "We remove access within one working day of someone leaving.", quotes: quotes("Access is removed within one working day when someone leaves.") },
    5: { status: "draft", by: "model", answer: "We back up our databases every day and test restoring all of them twice a year.", quotes: quotes("We test restoring from a backup twice a year.") },
    6: { status: "draft", by: "model", answer: "We tell affected customers within 72 hours of confirming an incident.", quotes: quotes("Customers whose data is affected are told within 72 hours of the incident being confirmed."), missing: "How customers would be contacted." },
    7: { status: "match", by: "library", choice: "No", answer: library.answers[3]!.answer, from: { id: "sample-iso", version: 1 } },
  };
  const tabs: Tab[] = [{ name: "Security", columns: { question: 1, choice: 2, answer: 3 }, loose: [] }];
  const rows = [["#", "Question", "Yes/No", "Comment"], ...FORM.map(([, question], at) => [String(at + 1), question, "", ""])];
  const item = (at: number, more: Partial<Item>): Item => ({ id: `q${at + 1}`, tab: 0, row: at + 1, section: FORM[at]![0], question: FORM[at]![1], before: at === 0 ? null : FORM[at - 1]![1], also: [], ...FRESH, ...more });
  const open: Questionnaire = { id: "sample-open", name: "Vendor security review", customer: "Northwind Bank", due: dayAfter(today, 6), at: now - day, sentAt: null, file: null, tabs, items: FORM.map((_, at) => item(at, fill[at] ?? {})), removed: [], run: null };
  const was = (at: number, choice: Item["choice"], answer: string, from: Item["from"]): Item => item(at, { status: "ready", by: "library", choice, answer, from, approvedAt: now - 40 * day, sent: { choice, answer } });
  const sent: Questionnaire = {
    id: "sample-sent",
    name: "Supplier questionnaire",
    customer: "Halden Health",
    due: null,
    at: now - 41 * day,
    sentAt: now - 40 * day,
    file: null,
    tabs,
    removed: [],
    run: null,
    items: [was(0, "Yes", library.answers[0]!.answer, { id: "sample-rest", version: 1 }), was(1, null, "Customer data is hosted in Frankfurt.", { id: "sample-hosting", version: 1 })],
  };
  return { library, questionnaires: [open, sent], texts: [POLICY], originals: new Map([["sample-open", [rows]], ["sample-sent", [rows.slice(0, 3)]]]) };
}
function dayAfter(day: string, days: number): string {
  const at = new Date(`${day}T12:00:00`);
  at.setDate(at.getDate() + days);
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}
