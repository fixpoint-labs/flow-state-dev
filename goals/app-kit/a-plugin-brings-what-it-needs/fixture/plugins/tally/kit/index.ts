/**
 * The goal's npm plugin, which needs board. Its module draws an id once, when it is evaluated: the
 * tally flow answers it, and so does notes-extra's for the tally it imports, so one module
 * instance answers one id twice.
 */
import { randomUUID } from "node:crypto";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";
import board from "board";

/** This module instance's id. */
export const instance = randomUUID();
/** The version published. */
export const version = "__VERSION__";

const order = ((globalThis as { __goalKitOrder?: string[] }).__goalKitOrder ??= []);

export default defineKit({
  name: "tally",
  requires: [board],
  install: () => {
    order.push("tally");
    return { flows: [defineFlow({ kind: "tally", actions: { ask: handler({ name: "ask", execute: () => ({ instance, version }) }) } } as never)()] };
  },
});
