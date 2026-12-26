/** The sample: one invented customer email, played through the newsroom's own rules. It lives in the page only. */
import { apply, type Edit, EMPTY, type HandOn, type Story } from "./rules";

const ID = "sample";
const DRAFT = `Harbor 2.3 is here

Exports now run 5 times faster, and single sign-on is included in every plan.

Your account gets the update on Monday. You don't need to do anything.`;
const FIXED = `Exports now run up to 3 times faster, and single sign-on is included in the Business and Enterprise plans.

Your account gets the update on Monday. You don't need to do anything.`;

const hand = (work: HandOn, fix?: string): Edit => ({ do: "handOn", id: ID, work, fix });
const before: Edit[] = [
  { do: "send", id: ID, kind: "email", tip: "", draft: DRAFT },
  hand({
    desk: "report",
    facts: [
      { text: "Exports run up to 3 times faster in 2.3.", source: "CHANGELOG.md" },
      { text: "Single sign-on is part of the Business and Enterprise plans.", source: "docs/plans.md" },
      { text: "All accounts get 2.3 on Monday.", source: "notes/rollout.md" },
    ],
  }),
];
const rest: Edit[] = [
  {
    do: "sendBack",
    id: ID,
    from: "check",
    to: "write",
    problems: [
      { quote: "5 times faster", reason: "The changelog says up to 3 times." },
      { quote: "included in every plan", reason: "The plans page lists it for Business and Enterprise only." },
    ],
  },
  hand({ desk: "write", headline: "Harbor 2.3 is here", body: FIXED }, "Both now say what the changelog and the plans page say."),
  hand({
    desk: "check",
    checks: [
      { fact: "f1", holds: true, says: "CSV and PDF export: up to 3x faster" },
      { fact: "f2", holds: true, says: "SSO: Business, Enterprise" },
      { fact: "f3", holds: true, says: "Monday: 100% of accounts" },
    ],
  }),
  hand({ desk: "copy", headline: "Harbor 2.3 is here", body: FIXED }),
];

/** The email at each step: with the fact-checker, sent back, fixed, and on to the end. */
export const FRAMES: readonly Story[] = (() => {
  let room = before.reduce((now, edit) => apply(now, edit, 0), EMPTY);
  // Everyone in the sample is at work the moment it lands.
  const at = () => ({ ...room.stories[0]!, run: { tries: 1, at: 0, sent: { flow: "", requestId: "" } } });
  return [at(), ...rest.map((edit) => ((room = apply(room, edit, 0)), at()))];
})();
/** The step where the fact-checker has just sent it back. */
export const BOUNCED = 1;
