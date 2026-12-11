/**
 * The Teammates lab leg a serves: the lab's own host (`packages/teammates/host.mts`)
 * on its own workers, with every coding harness scripted (two models each, its
 * answer naming the harness, model and access it ran with), the app's one
 * default coder read from `TEAMMATES_HARNESS`, and each request taken as the
 * user it is signed in as (`signedInUser`), so a second principal can post.
 * `fsdev dev --config` serves it.
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { openTeammates } from "../../../../packages/teammates/host.mts";
import { signedInUser } from "../../../teammates-lab/lab.mts";

const need = (key: string) => {
  const value = process.env[key];
  if (value === undefined || value === "") throw new Error(`closure lab: ${key} is unset`);
  return value;
};

const store = need("TEAMMATES_STORE");
mkdirSync(dirname(store), { recursive: true });

export default await openTeammates({
  store,
  model: process.env.TEAMMATES_MODEL ?? "openai/gpt-6-luna",
  userId: need("TEAMMATES_USER"),
  user: signedInUser,
  workdir: need("TEAMMATES_WORKDIR"),
  runsRoot: join(dirname(store), "teammates-runs"),
  harness: need("TEAMMATES_HARNESS"),
  scriptedHarnessStepMs: 200,
});
