/**
 * Tests for `fsd/one-error-text`: the lint that keeps a thrown value's text in
 * `errorText`. Each case plants the inline ternary where a copy would be
 * written (a package, an app, a lab, a goal, a test) and expects a report, or
 * plants it in the helper's own file, or writes a variant that reads something
 * else, and expects none. The config cases lint through the repo's own
 * `eslint.config.mjs`, so a rule that stopped reading a directory fails here.
 *
 * Run with `node --test scripts/eslint-rules/one-error-text.test.mjs`.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import plugin, { ERROR_TEXT_HOME } from "./one-error-text.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** The copy, as the helper writes it. */
const COPY = "export const text = (error: unknown) => error instanceof Error ? error.message : String(error);";

function lint(code) {
  const linter = new Linter({ configType: "flat" });
  return linter.verify(code, [
    {
      files: ["**/*.ts"],
      languageOptions: { parser: tseslint.parser },
      plugins: { fsd: plugin },
      rules: { "fsd/one-error-text": "error" },
    },
  ], "x.ts");
}

/** What the repo's own config reports for `code` at `filePath`. */
async function lintAt(filePath, code) {
  const eslint = new ESLint({ cwd: ROOT });
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter((message) => message.ruleId === "fsd/one-error-text");
}

describe("fsd/one-error-text", () => {
  it("reports the ternary whatever the value is called and however it is parenthesised", () => {
    assert.equal(lint(COPY).length, 1);
    assert.equal(lint("try {} catch (err) { log(`failed: ${err instanceof Error ? err.message : String(err)}`); }").length, 1);
    assert.equal(lint("const m = (cause instanceof Error) ? (cause.message) : (String(cause));").length, 1);
    assert.equal(lint("const m = result.reason instanceof Error ? result.reason.message : String(result.reason);").length, 1);
  });

  it("leaves variants that read something else alone", () => {
    assert.equal(lint('const m = e instanceof Error ? e.message : "unknown error";').length, 0);
    assert.equal(lint("const m = e instanceof Error ? e.message : JSON.stringify(e);").length, 0);
    assert.equal(lint("const m = e instanceof Error ? e.stack ?? e.message : String(e);").length, 0);
    assert.equal(lint("const m = a instanceof Error ? a.message : String(b);").length, 0);
    assert.equal(lint("const m = e instanceof TypeError ? e.message : String(e);").length, 0);
  });

  it("through the repo's config, reports a copy in a package, an app, a lab, a goal and a test", async () => {
    for (const at of [
      "packages/engine/src/copy.ts",
      "apps/kitchen-sink/lib/copy.ts",
      "labs/teammates/src/copy.tsx",
      "goals/task-board/copy.mts",
      "packages/workforce/test/copy.test.ts",
    ]) {
      assert.equal((await lintAt(at, COPY)).length, 1, at);
    }
  });

  it("through the repo's config, allows the helper's own file and the registry copied into adopters' apps", async () => {
    assert.equal((await lintAt(ERROR_TEXT_HOME, COPY)).length, 0);
    assert.equal((await lintAt("packages/ui/registry/components/copy.tsx", COPY)).length, 0);
    assert.equal((await lintAt("apps/kitchen-sink/components/flow-state/copy.tsx", COPY)).length, 0);
  });
});
