/**
 * The plugin the goal adds: it needs tally (npm), board (Git) and base (a folder), and uses the
 * library stamp. Its flow answers the tally instance it imported, the order the app installed
 * kits in, and what stamp gave it.
 */
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";
import board from "board";
import stamp from "stamp";
import tally, { instance } from "tally";

const order = ((globalThis as { __goalKitOrder?: string[] }).__goalKitOrder ??= []);

export default defineKit({
  name: "notes-extra",
  requires: [tally, board],
  install: () => {
    order.push("notes-extra");
    return { flows: [defineFlow({ kind: "notes-extra", actions: { ask: handler({ name: "ask", execute: () => ({ tally: instance, order: [...order], stamp }) }) } } as never)()] };
  },
});
