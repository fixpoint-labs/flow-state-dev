/** What `fsdev run` loads for the fallback-retries goal: the `retries` flow at `GOAL_SETTING`, as the `cli` reading. See `host.mts`. */
import { buildHost } from "./host.mts";

export default buildHost("cli", Number(process.env.GOAL_SETTING ?? "1"));
