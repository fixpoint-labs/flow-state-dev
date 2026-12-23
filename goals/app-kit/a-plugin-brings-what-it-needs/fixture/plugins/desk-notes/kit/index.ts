/** A plugin that needs nothing: it loads whatever happens to the plugins beside it. */
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";

export default defineKit({
  name: "desk-notes",
  install: () => ({ flows: [defineFlow({ kind: "desk-notes", actions: { ask: handler({ name: "ask", execute: () => ({ answer: "desk notes are served" }) }) } } as never)()] }),
});
