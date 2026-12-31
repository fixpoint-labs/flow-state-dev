/** A setting the lab no longer has stops the start by name: ignored, the reviews an app turned on would stop with nothing said. */
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { openWorkstation } from "../host.mts";

it("refuses `pullRequestReview`, naming it", async () => {
  const at = join(tmpdir(), "workstation-retired-options");
  const options = { store: join(at, "workstation.sqlite"), model: "openai/gpt-6-luna", userId: "you", workdir: at, runsRoot: join(at, "runs"), pullRequestReview: () => undefined };
  await expect(openWorkstation(options)).rejects.toThrow("`pullRequestReview`");
});
