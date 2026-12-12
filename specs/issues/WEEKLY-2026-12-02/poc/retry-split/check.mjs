/**
 * Re-derives the counts the spec rests on: two retry loops, one production
 * caller each, and a classifier that does not mention TypeError.
 *
 * This asserts the split on the tree it is pointed at. It fails once the
 * split is gone, which is the point of the spec. It is not a package test.
 *
 * CHECK_PLANT=1 pretends a second production caller exists, and must exit 1.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../../../../..", import.meta.url).pathname;
const packages = join(root, "packages");

function relPath(file) {
  const norm = file.replaceAll("\\", "/");
  const at = norm.indexOf("/packages/");
  if (at < 0) throw new Error(`outside packages: ${file}`);
  return norm.slice(at + 1);
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "test") continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) walk(path, out);
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(path);
  }
  return out;
}

const files = walk(packages);
const calls = { retryWithPolicy: [], runWithRetryPolicy: [], pRetryImport: [] };

for (const file of files) {
  const text = readFileSync(file, "utf8");
  const rel = relPath(file);
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const at = `${rel}:${i + 1}`;
    if (line.includes("retryWithPolicy(") && !line.includes("function retryWithPolicy")) {
      calls.retryWithPolicy.push(at);
    }
    if (line.includes("runWithRetryPolicy(") && !line.includes("function runWithRetryPolicy")) {
      calls.runWithRetryPolicy.push(at);
    }
    if (line.includes('from "p-retry"') || line.includes("from 'p-retry'")) {
      calls.pRetryImport.push(at);
    }
  });
}

if (process.env.CHECK_PLANT === "1") {
  calls.retryWithPolicy.push("planted/extra.ts:1");
}

const policy = readFileSync(join(packages, "core/src/helpers/retry-policy.ts"), "utf8");
const classifier = policy.slice(policy.indexOf("export function isRetryableUnderPolicy"));
const problems = [];

function eq(name, got, want) {
  const a = [...got].sort().join(",");
  const b = [...want].sort().join(",");
  if (a !== b) problems.push(`${name}\n  got  ${a}\n  want ${b}`);
}

eq("retryWithPolicy production calls", calls.retryWithPolicy, [
  "packages/engine/src/execution/executeBlock.ts:389",
]);
eq("runWithRetryPolicy production calls", calls.runWithRetryPolicy, [
  "packages/core/src/blocks/internal/tool-executor.ts:131",
]);
eq("p-retry imports under packages/*/src", calls.pRetryImport, [
  "packages/engine/src/execution/retry.ts:9",
]);
if (classifier.includes("TypeError")) {
  problems.push("isRetryableUnderPolicy mentions TypeError; the spec's count says it does not");
}

if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("retry split counts hold");
console.log(JSON.stringify(calls, null, 2));
