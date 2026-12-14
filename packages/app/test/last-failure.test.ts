// FIX-3227: the recovery start's failure is shown beside the failed restart it followed, whether or
// not that put-back changed anything: the Settings screen names both starts.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readLastFailure, recordFailure, recordRetryFailure } from "../src/host/server/last-failure";

let dataRoot: string;
beforeEach(() => void (dataRoot = mkdtempSync(join(tmpdir(), "fsd-last-failure-"))));
afterEach(() => rmSync(dataRoot, { recursive: true, force: true }));

describe("recordRetryFailure", () => {
  it("attaches the recovery start's failure to a failed restart that put nothing back", () => {
    recordFailure(dataRoot, "a dependency is gone");

    recordRetryFailure(dataRoot, "still gone");

    expect(readLastFailure(dataRoot)).toMatchObject({ message: "a dependency is gone", retry: { message: "still gone" } });
  });

  it("with no failed restart recorded, records the failure as the first", () => {
    recordRetryFailure(dataRoot, "failed");

    expect(readLastFailure(dataRoot)).toMatchObject({ message: "failed" });
    expect(readLastFailure(dataRoot)!.retry).toBeUndefined();
  });
});
