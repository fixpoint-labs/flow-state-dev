/**
 * Goal check — a verified webhook delivery runs the bound handler end to end.
 *
 * Real model, real path, out of CI. See goal.md for the contract.
 *
 * This file owns the contract and the assertions, graded against the held-out
 * fixture. The real path lives in `harness.mts`, run with cwd = apps/kitchen-sink
 * so `@flow-state-dev/*` and `zod` resolve (goals/ is not that app — same reason
 * the chat-agent goal shells `fsdev` from the app).
 *
 * The harness sends a real signed Stripe-style POST through the real webhook
 * adapter + dispatch + a real generator, and a forged POST, then reports what
 * landed in the session store. We assert that the verified delivery's
 * payload-derived effect (lastInvoice + the model's extracted company) is
 * present and graded against the fixture, and that the forged delivery was
 * rejected with no effect: leg a grades the verified delivery, leg b the
 * forged one, both over the one harness run in setup. Built on the goal DSL
 * (`goals/lib/goal.mts`).
 *
 * Run: pnpm tsx goals/webhook-transport/runs-the-bound-handler-on-a-verified-delivery/run.mts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { KITCHEN_SINK, goalModel, loadFixture, runHarness } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const fixture = loadFixture<{
  invoiceId: string;
  customer: string;
  memo: string;
  expectCompany: string;
}>(import.meta.url, "event.json");

const SECRET = "whsec_goal_check";
// The portable id: the harness's resolver applies whatever gateway the env
// provides. Override with GOAL_MODEL to match a differently-named gateway.
const MODEL = goalModel();

interface Observation {
  verifiedStatus: number;
  forgedStatus: number;
  forgedSessionExists: boolean;
  state: { lastInvoice?: string; company?: string } | null;
  model: string;
}

await goal("webhook-transport › it runs the bound handler on a verified delivery", { model: MODEL, issue: "FIX-439" })
  .setup(({ say, scratch }) => {
    const r = runHarness<Observation>({
      app: KITCHEN_SINK,
      harness: new URL("./harness.mts", import.meta.url),
      env: {
        GOAL_FIXTURE: JSON.stringify(fixture),
        GOAL_SECRET: SECRET,
        GOAL_MODEL: MODEL,
      },
    });
    // The whole observation goes to a file, so the log stays short and a failure can still be read in full.
    const observations = join(scratch, "observations.json");
    writeFileSync(observations, JSON.stringify(r, null, 2));
    say(`observations: ${observations}`);
    return { r };
  })
  .leg("a", "a verified delivery runs the handler on its payload", ({ r, fail, check, evidence }) => {
    // The positive: assert the handler's payload-derived effect, read from the
    // session store, graded against the held-out fixture — NOT the 202 ack.
    check("accepted", r.verifiedStatus === 202, `verified delivery was not accepted: expected 202, got ${r.verifiedStatus}`);
    if (r.state === null) {
      fail("effect", "verified delivery produced no session state within 60s");
      return;
    }
    check(
      "effect",
      r.state.lastInvoice === fixture.invoiceId,
      `lastInvoice mismatch: expected "${fixture.invoiceId}", got "${r.state.lastInvoice}" — the handler did not run on this payload`,
    );
    const company = String(r.state.company ?? "");
    check(
      "effect",
      company.toLowerCase().includes(fixture.expectCompany.toLowerCase()),
      `extracted company did not contain "${fixture.expectCompany}" — got "${company}" — the model did not read the memo (or the handler dropped its output)`,
    );
    evidence(
      `verified delivery ran the bound handler: session state { lastInvoice: "${r.state.lastInvoice}", company: "${r.state.company}" } ` +
        `graded against fixture, from the session store, not the 202 ack. model: ${r.model}`,
    );
  })
  .leg("b", "a forged delivery is refused and leaves no session", ({ r, check, evidence }) => {
    // The forged-signature negative is the anti-game guard: it proves verification
    // is real, so the positive isn't just "any POST writes state".
    check("forged", r.forgedStatus === 401, `forged signature was not rejected: expected 401, got ${r.forgedStatus}`);
    check("forged", !r.forgedSessionExists, "forged signature created a session — the handler ran without verification");
    evidence(`forged signature → ${r.forgedStatus} with no session`);
  })
  .run();
