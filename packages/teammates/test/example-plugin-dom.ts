/**
 * A DOM for an example plugin's screen test, which must stay in vitest's node environment: the
 * real host it runs beside loads plugin code through node's module hooks, and vitest's own DOM
 * environment rewrites the addresses those need. Import it first, before testing-library.
 */
import { builtinEnvironments } from "vitest/environments";

await builtinEnvironments["happy-dom"].setup(globalThis, { happyDOM: { width: 1440, height: 900 } });
