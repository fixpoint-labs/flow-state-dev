/**
 * The example the tests and the README use: a support-ticket triage workflow over a small catalog of
 * handler blocks. The blocks stand in for anything a catalog can hold (generators, sequencers,
 * mixin-using blocks); handlers keep the run deterministic.
 */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import type { Catalog } from "./compile";
import type { WorkflowSpec } from "./spec";

const text = z.object({ text: z.string() });

export const catalog = {
  classify: handler({
    name: "classify",
    inputSchema: text,
    outputSchema: z.object({ label: z.enum(["bug", "question"]), severity: z.number() }),
    execute: ({ text }) => (/crash|error|broken/i.test(text) ? { label: "bug" as const, severity: /crash/i.test(text) ? 3 : 2 } : { label: "question" as const, severity: 1 })
  }),
  reproduce: handler({
    name: "reproduce",
    inputSchema: text,
    outputSchema: z.object({ reproduced: z.boolean(), via: z.string() }),
    execute: ({ text }) => ({ reproduced: true, via: `steps from "${text.slice(0, 20)}"` })
  }),
  searchDocs: handler({
    name: "search-docs",
    inputSchema: text,
    outputSchema: z.object({ reproduced: z.boolean(), via: z.string() }),
    execute: () => ({ reproduced: false, via: "docs: getting-started" })
  }),
  tag: handler({
    name: "tag",
    inputSchema: text,
    outputSchema: z.array(z.string()),
    execute: ({ text }) => text.toLowerCase().match(/login|billing|export/g) ?? []
  }),
  route: handler({
    name: "route",
    inputSchema: z.object({ label: z.string(), severity: z.number() }),
    outputSchema: z.string(),
    execute: ({ label, severity }) => (label === "bug" && severity >= 3 ? "on-call" : label === "bug" ? "eng" : "support")
  }),
  scan: handler({
    name: "scan",
    inputSchema: z.object({ file: z.string() }),
    outputSchema: z.object({ file: z.string(), safe: z.boolean() }),
    execute: ({ file }) => ({ file, safe: !file.endsWith(".exe") })
  }),
  /** Each pass scores one higher than the last, so a loop shows its rounds. */
  draftReply: handler({
    name: "draft-reply",
    inputSchema: z.object({ text: z.string(), previous: z.unknown() }),
    outputSchema: z.object({ reply: z.string(), score: z.number() }),
    execute: ({ text, previous }) => {
      const score = ((previous as { score?: number } | null)?.score ?? 0) + 1;
      return { reply: `Draft ${score} for: ${text}`, score };
    }
  }),
  /** Waits for a person to approve the reply: shows a compiled workflow suspends and resumes. */
  approveReply: handler({
    name: "approve-reply",
    inputSchema: z.object({ reply: z.string() }),
    outputSchema: z.object({ sent: z.boolean(), reply: z.string() }),
    execute: async ({ reply }, ctx) => {
      const answer = await ctx.suspendForUser({ kind: "approval", prompt: `Send "${reply}"?` });
      return { sent: !answer.cancelled && answer.approved === true, reply };
    }
  })
} satisfies Catalog;

export const triageConfig: WorkflowSpec = {
  name: "triage",
  description: "Classify a ticket, look into it, tag and route it, scan its files, and draft a reply.",
  steps: [
    { block: "classify", input: { text: "$input.text" }, as: "kind" },
    {
      if: { ref: "$.label", eq: "bug" },
      then: [{ block: "reproduce", input: { text: "$input.text" } }],
      else: [{ block: "searchDocs", input: { text: "$input.text" } }],
      as: "found"
    },
    {
      parallel: {
        tags: [{ block: "tag", input: { text: "$input.text" } }],
        owner: [{ block: "route", input: "$steps.kind" }]
      },
      as: "meta"
    },
    { forEach: "$input.files", do: [{ block: "scan", input: { file: "$" } }], as: "scans" },
    { loop: { until: { ref: "$.score", gt: 2 }, max: 5 }, do: [{ block: "draftReply", input: { text: "$input.text", previous: "$" } }] }
  ],
  output: {
    label: "$steps.kind.label",
    owner: "$steps.meta.owner",
    tags: "$steps.meta.tags",
    reproduced: "$steps.found.reproduced",
    scans: "$steps.scans",
    reply: "$.reply",
    rounds: "$.score"
  }
};
