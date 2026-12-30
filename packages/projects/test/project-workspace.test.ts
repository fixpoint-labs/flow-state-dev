/**
 * `checkoutFor`: which operator checkout, if any, a run on a project works in.
 * The match itself, on the principal the run source reads; the runs that go
 * through it are Workforce's `project-workspace-task` suite.
 */
import { describe, expect, it } from "vitest";
import { checkoutFor, type ProjectCheckout } from "../src/project-workspace";

const ORG = "lab";
const FSD_REMOTE = "https://github.com/acme/fsd.git";
const CHECKOUT = "/srv/checkouts/fsd";
const checkouts: ProjectCheckout[] = [{ remote: FSD_REMOTE, checkout: CHECKOUT, projects: [{ orgId: ORG, id: "fsd" }], baseRef: "main" }];

describe("checkoutFor", () => {
  it("maps a run whose session names no organization to nothing (BR-21)", () => {
    // The engine refuses a session with no verified organization at its door,
    // so this is the match itself, on the principal the source reads.
    const project = { id: "fsd", repository: FSD_REMOTE };
    expect(checkoutFor(checkouts, "shared", project, { orgId: ORG })).toMatchObject({ checkout: CHECKOUT });
    expect(checkoutFor(checkouts, "shared", project, {})).toBeUndefined();
    expect(checkoutFor(checkouts, "shared", project, { tenantId: "t1" })).toBeUndefined();
  });

  it("never maps a private project", () => {
    expect(checkoutFor(checkouts, "private", { id: "fsd", repository: FSD_REMOTE }, { orgId: ORG })).toBeUndefined();
  });
});
