/** A made-up project for the first visit. It lives in the page only. */
import { type Board, type Finding, MINUTE, type Pull, type Reviewed, type Run, summaryOf } from "./rules";

const NOW = Date.now();
const HOUR = 60 * MINUTE;
const [SOL, SONNET] = ["openai/gpt-6-sol", "anthropic/claude-sonnet-5-6"];
const pull = (n: number, title: string, more: Partial<Pull>): Pull => ({
  n, title, author: "mira", whose: "ours", first: false, fork: false, draft: false, base: "main", branch: `work-${n}`, head: `${n}a7c3e10`, created: NOW - 50 * HOUR, updated: NOW - 3 * HOUR,
  added: 120, removed: 18, files: 6, labels: [], fits: "yes", verdict: "CLEAN", decision: null, approvedBy: [], changesBy: [], threads: 0, threadsMore: false, failing: [], failed: 0, running: 0, kind: "feature", kindBy: "title", touches: [], withheld: false,
  ...more,
});
const finding = (id: string, path: string, line: number, quote: string, said: Finding["said"], votes: Finding["votes"] = []): Finding => ({ id, path, line, quote, said, votes, settled: null });
const run: Run = {
  id: "sample", at: NOW - HOUR, ended: NOW - HOUR + 90_000, head: "214a7c3e10", models: [SOL, SONNET], note: "", state: "done", done: 4, total: 4, read: 5, unread: [{ path: "pnpm-lock.yaml", why: "A lock file" }], trouble: [], dropped: 0,
  findings: [
    finding("s1", "src/invites/accept.ts", 22, "const invite = await invites.find(params.id);", [
      { model: SOL, severity: "must", topic: "security", title: "Anyone who guesses an invite's number can join the team", why: "The invite is looked up by its number alone. The secret from the email is read, and never compared.", fix: "Look the invite up by its secret, or compare the two before accepting." },
      { model: SONNET, severity: "must", topic: "security", title: "The secret in the link isn't checked", why: "Any signed-in user can post another invite's id and is added with that invite's role.", fix: "Compare the secret in constant time and refuse when it differs." },
    ]),
    finding("s2", "src/invites/accept.ts", 31, "await members.add(invite.teamId, user.id);\nawait invites.remove(invite.id);", [{ model: SONNET, severity: "should", topic: "bug", title: "Two presses can use one invite twice", why: "The member is added before the invite is removed, so two requests at once both find it.", fix: "Remove the invite first, and add the member only when that removed one." }], [{ model: SOL, says: "agrees", why: "Nothing holds the invite between the two calls." }]),
    finding("s3", "src/invites/send.ts", 14, "expires: Date.now() + WEEK,", [{ model: SOL, severity: "should", topic: "bug", title: "Invites sent twice keep the old end date", why: "Sending again seems to leave the first date in place.", fix: "Set the date again on every send." }], [{ model: SONNET, says: "disagrees", why: "The line runs on every send, and save() writes the whole invite." }]),
  ],
};
const pulls = [
  pull(221, "fix: keep the draft when the window closes", { kind: "fix", decision: "approved", approvedBy: ["jonas"], added: 44, removed: 9, files: 3 }),
  pull(219, "docs: how to run it behind a proxy", { kind: "docs", author: "lu-chen", whose: "outside", first: true, fork: true, added: 61, removed: 2, files: 1 }),
  pull(214, "feat(teams): invite people by email", { added: 412, removed: 37, files: 11, touches: ["Sign-in and secrets"], threads: 2 }),
  pull(217, "Speed up search on long lists", { kind: "upkeep", kindBy: "model", author: "tkowalski", whose: "outside", fork: true, fits: "no", verdict: "DIRTY", failed: 2, failing: ["test", "lint"] }),
  pull(220, "spec: shared calendars", { kind: "spec", decision: "needed", verdict: "BLOCKED", added: 230, removed: 0, files: 2 }),
  pull(222, "chore(deps): newer date library", { kind: "upkeep", author: "dependabot", whose: "bot", running: 3, verdict: "BLOCKED", touches: ["Dependencies"], added: 12, removed: 12, files: 2 }),
  pull(205, "feat: dark mode for the reports", { draft: true, updated: NOW - 9 * 24 * HOUR }),
];
export const SAMPLE_BOARD: Board = { repository: "acme/shop", main: "main", at: NOW, reading: false, trouble: null, pulls, total: pulls.length, reviews: { 214: summaryOf(run) } };
export const sampleReviewed = (n: number): Reviewed | null => (n === 214 ? { repository: "acme/shop", n, title: pulls[2]!.title, runs: [run] } : null);
