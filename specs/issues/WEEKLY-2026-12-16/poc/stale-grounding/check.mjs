#!/usr/bin/env node
/**
 * Weekly review WEEKLY-2026-12-16. The mechanism list, mixins.md, and Shift
 * Manager's running summary still teach shapes this week replaced.
 *
 * PASS: none of the needles remain.
 * FAIL: today's main, and any rewrite that keeps one needle.
 *
 *   node specs/issues/WEEKLY-2026-12-16/poc/stale-grounding/check.mjs
 *   CHECK_PLANT=1 node specs/issues/WEEKLY-2026-12-16/poc/stale-grounding/check.mjs
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../../../..");

const needles = [
  {
    file: "docs/mechanisms/mechanisms.yaml",
    needle: "replyRequested",
    why: "worker-messages still describes a reply-owed message",
  },
  {
    file: "docs/mechanisms/mechanisms.yaml",
    needle: "sendMessage({ wait })",
    why: "worker-messages still parks a public wait on sendMessage",
  },
  {
    file: "docs/mechanisms/mechanisms.yaml",
    needle: "status held",
    why: "task still names the filer's hold as status held",
  },
  {
    file: "docs/mechanisms/mechanisms.yaml",
    needle: "holdTaskForUser",
    why: "suspension overlap still names a removed hold helper",
  },
  {
    file: "docs/architecture/mixins.md",
    needle: "ten tools",
    why: "mixins.md still counts ten task-board tools",
  },
  {
    file: "packages/shift-manager/src/surfaces/ShiftCoordinator.tsx",
    needle: "workstream",
    why: "the running summary still calls owner sessions workstreams",
  },
  {
    file: "packages/shift-manager/src/lib/tasks.ts",
    needle: "workstreams:",
    why: "shiftSummary still returns a workstreams count of owner sessions",
  },
];

const hits = [];
for (const row of needles) {
  const text = readFileSync(resolve(root, row.file), "utf8");
  if (text.includes(row.needle)) hits.push(row);
}

if (process.env.CHECK_PLANT === "1") {
  const planted = needles[0];
  const text = readFileSync(resolve(root, planted.file), "utf8") + "\nreplyRequested\n";
  if (!text.includes(planted.needle)) {
    console.error("FAIL · plant did not introduce the needle");
    process.exit(1);
  }
  console.log("FAIL · planted replyRequested");
  process.exit(1);
}

if (hits.length === 0) {
  console.log("PASS");
  process.exit(0);
}

console.log(`FAIL · ${hits.length}`);
for (const row of hits) console.log(`  ${row.file}: ${row.why}`);
process.exit(1);
