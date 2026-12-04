/**
 * `fsd/one-error-text`: a thrown value's text comes from `errorText`.
 *
 * `errorText(e)` (contracts `helpers/error-text.ts`, re-exported by
 * `@flow-state-dev/core/helpers`) is `e instanceof Error ? e.message : String(e)`.
 * Every other file calls the helper rather than writing the ternary out. This
 * rule reports the exact ternary, whatever the
 * value is called and however it is parenthesised. A variant that reads
 * something else (`.stack`, `JSON.stringify`, a fixed fallback) is a different
 * expression and is not reported.
 */

/** The one file the ternary may be written in. */
export const ERROR_TEXT_HOME = "packages/contracts/src/helpers/error-text.ts";

const SOURCE = "*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}";

/** Where the rule reads: every package, app, lab, goal and example, tests included. */
export const ERROR_TEXT_SOURCE = {
  files: [`packages/**/${SOURCE}`, `apps/**/${SOURCE}`, `labs/**/${SOURCE}`, `goals/**/${SOURCE}`, `examples/**/${SOURCE}`],
  ignores: [
    ERROR_TEXT_HOME,
    // Registry components are copied whole into an adopter's app, and
    // byte-identical into Kitchen Sink's components/flow-state/; they import
    // only what their registry item declares.
    "packages/ui/registry/**",
    "apps/kitchen-sink/components/flow-state/**",
    // Standalone scripts spawned by path, which import no workspace package.
    "packages/cursor/runtime/*.mjs",
    "packages/shift-manager/teams/devteam/acceptance-check.mjs",
    // Still write the ternary out; drop each entry once its file calls `errorText`.
    "packages/harness-manager/src/kit/code-with.ts",
    "packages/harness-manager/src/manager.ts",
    "packages/harness-manager/src/screenshots.ts",
  ],
};

const rule = {
  meta: {
    type: "suggestion",
    docs: { description: "Read a thrown value's text with errorText instead of writing the ternary inline" },
    schema: [],
    messages: {
      inline:
        "`{{value}} instanceof Error ? {{value}}.message : String({{value}})` is `errorText({{value}})`; import it from @flow-state-dev/core/helpers (or @flow-state-dev/contracts/helpers).",
    },
  },
  create(context) {
    const source = context.sourceCode;
    return {
      ConditionalExpression(node) {
        const { test, consequent, alternate } = node;
        if (test.type !== "BinaryExpression" || test.operator !== "instanceof") return;
        if (test.right.type !== "Identifier" || test.right.name !== "Error") return;
        const value = source.getText(test.left);
        if (consequent.type !== "MemberExpression" || consequent.computed || consequent.optional) return;
        if (consequent.property.type !== "Identifier" || consequent.property.name !== "message") return;
        if (source.getText(consequent.object) !== value) return;
        if (alternate.type !== "CallExpression" || alternate.callee.type !== "Identifier" || alternate.callee.name !== "String") return;
        if (alternate.arguments.length !== 1 || source.getText(alternate.arguments[0]) !== value) return;
        context.report({ node, messageId: "inline", data: { value } });
      },
    };
  },
};

/** The rule, merged into the `fsd` plugin in `eslint.config.mjs`. */
export default { rules: { "one-error-text": rule } };
