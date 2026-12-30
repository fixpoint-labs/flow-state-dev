/** The plugin's flow: what its screens read (`show`, `waiting`) and the actions they run. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { add, EMPTY, KEEP, waiting as count } from "../ui/rules";
import { SAMPLE } from "./sample";
import { areaOrOther, filedSchema, signalSchema, stateSchema } from "./schema";
import { investigate, reviewTasks } from "./investigate";
import { change, read, resources } from "./store";

const ok = z.object({ ok: z.boolean() });
const id = z.string().min(1).max(300);

/** What the page read of past conversations, from before the plugin was added too. */
const record = handler({
  name: "record",
  inputSchema: z.object({ seen: z.array(z.object({ sessionId: id, signals: z.array(signalSchema).max(200), filed: z.array(filedSchema).max(200) })).max(300), done: z.boolean() }),
  outputSchema: ok,
  resources,
  execute: (input, ctx) =>
    change(ctx, (now) => {
      const base = now.sample ? EMPTY : now;
      const state = input.seen.reduce((held, one) => add(held, one.sessionId, one as never), base);
      return { state: input.done ? { ...state, lookedAt: Date.now(), seenAt: state.seenAt || Date.now() } : state, result: { ok: true } };
    }),
});
const seen = handler({
  name: "seen",
  inputSchema: z.object({}),
  outputSchema: ok,
  resources,
  execute: (_input, ctx) => change(ctx, (now) => ({ state: { ...now, seenAt: Date.now() }, result: { ok: true } })),
});
const dismiss = handler({
  name: "dismiss",
  inputSchema: z.object({ key: z.string().min(1).max(700), back: z.boolean() }),
  outputSchema: ok,
  resources,
  execute: ({ key, back }, ctx) =>
    change(ctx, (now) => {
      const rest = now.dismissed.filter((one) => one !== key);
      return { state: { ...now, dismissed: back ? rest : [key, ...rest].slice(0, KEEP.dismissed) }, result: { ok: true } };
    }),
});
const settle = handler({
  name: "settle",
  inputSchema: z.object({ id, settled: z.boolean() }),
  outputSchema: ok,
  resources,
  execute: (input, ctx) => change(ctx, (now) => ({ state: { ...now, cases: now.cases.map((one) => (one.id === input.id ? { ...one, settled: input.settled } : one)) }, result: { ok: now.cases.some((one) => one.id === input.id) } })),
});
const removeCase = handler({
  name: "removeCase",
  inputSchema: z.object({ id }),
  outputSchema: ok,
  resources,
  execute: (input, ctx) => change(ctx, (now) => ({ state: { ...now, cases: now.cases.filter((one) => one.id !== input.id) }, result: { ok: true } })),
});
/** A standing rule was saved for the teammate, or taken out again. The rule itself is kept by Workstation. */
const noteFix = handler({
  name: "noteFix",
  inputSchema: z.object({ id, caseId: id, area: areaOrOther, worker: id, text: z.string().max(300), gone: z.boolean() }),
  outputSchema: ok,
  resources,
  execute: ({ gone, ...fix }, ctx) =>
    change(ctx, (now) => {
      const rest = now.fixes.filter((one) => one.id !== fix.id);
      return { state: { ...now, fixes: gone ? rest : [{ ...fix, at: Date.now() }, ...rest].slice(0, KEEP.fixes), cases: now.cases.map((one) => (one.id === fix.caseId ? { ...one, settled: !gone } : one)) }, result: { ok: true } };
    }),
});
const loadSample = handler({
  name: "loadSample",
  inputSchema: z.object({}),
  outputSchema: ok,
  resources,
  // Never over real data.
  execute: (_input, ctx) => change(ctx, (now) => (now.lookedAt > 0 || now.cases.length > 0 ? { state: now, result: { ok: false } } : { state: SAMPLE(Date.now()), result: { ok: true } })),
});
const clearSample = handler({
  name: "clearSample",
  inputSchema: z.object({}),
  outputSchema: ok,
  resources,
  execute: (_input, ctx) => change(ctx, (now) => (now.sample ? { state: EMPTY, result: { ok: true } } : { state: now, result: { ok: false } })),
});

const show = defineView({
  scope: "user",
  description: "Everything the plugin's screens draw.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: stateSchema, resources, execute: (_input, ctx) => read(ctx) as never }),
});
const waiting = defineView({
  scope: "user",
  description: "Findings to read, and problems spotted since the page was last open.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources, execute: (_input, ctx) => count(read(ctx)) }),
});

export const createFlow = () =>
  defineFlow({
    kind: "task-monitor",
    actions: Object.fromEntries([record, seen, dismiss, settle, removeCase, noteFix, loadSample, clearSample, investigate, reviewTasks].map((block) => [block.name, { inputSchema: block.inputSchema, block }])) as never,
    views: { show, waiting },
  })({ id: "task-monitor" });
