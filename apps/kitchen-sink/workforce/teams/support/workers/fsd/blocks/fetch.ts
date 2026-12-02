/**
 * `fetch`: read one page of the framework's docs by its URL, for `support.fsd`
 * alone (this folder registers it for that worker; its `tools:` line grants it).
 *
 * A post can steer the model to any URL, and on a deployed Kitchen Sink a post
 * is anyone's. So this is the tools package's `fetch` held to the docs hosts:
 * the starting URL and every redirect hop must be on flow-state.dev or
 * www.flow-state.dev, or the call fails with a refusal the model reads, and
 * nothing off those hosts is requested. An allowlist always uses the built-in
 * provider, so it needs no key.
 */
import { fetch } from "@flow-state-dev/tools/fetch";

export default fetch({ allowedHosts: ["flow-state.dev", "www.flow-state.dev"] }).as({
  name: "fetch",
  description:
    "Fetch a page of the flow-state-dev docs (https://flow-state.dev) and return its content as markdown. Any other site is refused.",
});
