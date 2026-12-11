// @vitest-environment happy-dom
/**
 * A fill's address is origin-rooted (`/api/flows/app-ui-fills/...`): a page on a nested route
 * must fetch it from the origin, not from under its own path.
 */
import { describe, expect, it } from "vitest";
import { fillHref } from "../src/react/load-fill";

describe("fillHref", () => {
  it("reads a root-relative address against the origin, from a page on a nested route", () => {
    expect(fillHref("/api/flows/app-ui-fills/0/usage.js?v=1", "http://localhost:4000/settings/plugins")).toBe(
      "http://localhost:4000/api/flows/app-ui-fills/0/usage.js?v=1",
    );
  });
});
