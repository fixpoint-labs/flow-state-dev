/**
 * The fixture host for `fsdev run`: the working root is `CLOSURE_ROOT`,
 * `CLOSURE_PRINCIPALS` is `single` (default) or `multi`, and
 * `CLOSURE_DEAD_CODE_FILL=1` adds the app's code fill no flow declares, and
 * `CLOSURE_SHARED_USER_SCOPE=1` (a control) resolves the scopes as a
 * single-user host's.
 */
import { buildHost } from "./host.mts";

export default await buildHost({
  workingRoot: process.env.CLOSURE_ROOT!,
  principals: process.env.CLOSURE_PRINCIPALS === "multi" ? "multi" : "single",
  deadCodeFill: process.env.CLOSURE_DEAD_CODE_FILL === "1",
  sharedUserScope: process.env.CLOSURE_SHARED_USER_SCOPE === "1",
});
