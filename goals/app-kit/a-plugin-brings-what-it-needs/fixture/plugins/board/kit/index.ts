/**
 * The goal's Git plugin: a kit with one flow. Its install notes its name in the order the app
 * installs kits, which the notes-extra flow answers.
 */
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";

const order = ((globalThis as { __goalKitOrder?: string[] }).__goalKitOrder ??= []);

export default defineKit({
  name: "board",
  install: () => {
    order.push("board");
    return { flows: [defineFlow({ kind: "board", actions: { ask: handler({ name: "ask", execute: () => ({ board: "served" }) }) } } as never)()] };
  },
});
