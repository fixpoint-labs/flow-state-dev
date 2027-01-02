/**
 * Tests for `fsd/plugin-stored-names`, all through the repo's own
 * `eslint.config.mjs`, so a rule that stopped reading a plugin folder fails here.
 *
 * Run with `node --test scripts/eslint-rules/plugin-stored-names.test.mjs`.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

const eslint = new ESLint({ cwd: fileURLToPath(new URL("../..", import.meta.url)) });

async function reports(code, filePath = "plugins/shop/kit/store.ts") {
  const [result] = await eslint.lintText(`export const it = ${code};`, { filePath });
  assert.deepEqual(result.messages.filter((message) => message.ruleId === null), [], `${filePath} was not linted`);
  return result.messages.filter((message) => message.ruleId === "fsd/plugin-stored-names").length;
}

describe("fsd/plugin-stored-names", () => {
  for (const [why, code] of [
    ["a single record with no ref, stored under its name in the code", 'defineResource({ scope: "user" })'],
    ["a bare name", 'defineResource({ ref: "notes" })'],
    ["another plugin's name", 'defineResource({ ref: "bank/notes" })'],
    ["a name that only begins like the plugin's", 'defineResource({ ref: "shop-notes/all" })'],
    ["a collection under a bare name", 'defineResourceCollection({ pattern: "orders/*" })'],
    ["a collection that would list the plugin's single records", 'defineResourceCollection({ pattern: "shop/*" })'],
    ["a name worked out at run time", "defineResource({ ref: `shop/${kind}` })"],
    ["a config made elsewhere", "defineResource(config)"],
  ]) it(`refuses ${why}`, async () => assert.equal(await reports(code), 1));

  for (const [why, code] of [
    ["a single record", 'defineResource({ ...shared, ref: "shop/settings" })'],
    ["a collection", 'defineResourceCollection({ pattern: "shop/orders/*" })'],
    ["a deep collection", 'defineResourceCollection({ pattern: "shop/files/**" })'],
    ["Workstation's usage records, which a plugin reads", 'defineResourceCollection({ pattern: "worker-usage/**" })'],
  ]) it(`allows ${why}`, async () => assert.equal(await reports(code), 0));

  it("reads the example plugins, and leaves packages alone", async () => {
    assert.equal(await reports('defineResource({ ref: "notes" })', "examples/plugins/shop/kit/store.ts"), 1);
    assert.equal(await reports('defineResource({ ref: "notes" })', "packages/workforce/src/notes.ts"), 0);
  });
});
