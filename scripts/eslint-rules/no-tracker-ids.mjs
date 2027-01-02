/**
 * Two rules that keep tracker and process ids out of shipped source.
 *
 * `fsd/no-tracker-ids`: no id in what an adopter reads. An adopter reads a
 * JSDoc block (tsc copies it, and only it, into the published `.d.ts`, so it
 * is the editor hover) and runtime text: string and template literals and JSX
 * text, which become errors, log lines, UI copy and conformance test titles.
 * With `{ comments: "all" }`, for a file an adopter copies whole, every
 * comment counts.
 *
 * `fsd/no-tracker-id-comments`: no id in a `//` or `/* *\/` comment either.
 * A pointer rots and tells a reader nothing; say what the code does. The one
 * exception is the id inside `TODO(FIX-123)`, a follow-up still open. It is a
 * rule of its own so the bulk suppressions holding today's pointers never
 * cover a leak the first rule reports.
 *
 * There is no allow-list: a real exception takes a reasoned
 * `eslint-disable-next-line`.
 */

import { LINEAR_KEYS } from "../linear-keys.mjs";
import { neverPublish } from "../validate-publish-set.mjs";

/**
 * The one pattern: our Linear keys and our process ids. Every check that looks
 * for a tracker id imports it (or `LINEAR_KEYS`), so they cannot drift.
 */
export const TRACKER_ID = new RegExp(`\\b(?:${[...LINEAR_KEYS, "BP", "BR"].join("|")})-\\d+\\b`);

const SOURCE = "*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}";

/**
 * The files the rule reads, derived from the publish set rather than listed:
 * every package's `src` except the ones `validate-publish-set.mjs` holds out,
 * plus the two roots that ship from outside `src`. A package that starts
 * publishing is covered with no edit here.
 */
export const SHIPPED_SOURCE = {
  files: [
    `packages/*/src/**/${SOURCE}`,
    `packages/cursor/runtime/**/${SOURCE}`,
    // `@flow-state-dev/devtool`'s `dist-client` is built from here.
    `apps/devtool/src/**/${SOURCE}`,
  ],
  ignores: neverPublish.map((dir) => `packages/${dir}/src/**`),
};

/** Files an adopter copies into their own repo whole, so every comment counts. */
export const COPIED_WHOLE = { files: [`packages/ui/registry/**/${SOURCE}`, `examples/**/${SOURCE}`] };

/** `TODO(<id>)`: the id in it is a follow-up's address, the one comment id kept. */
const TODO_ID = new RegExp(`\\bTODO\\((?:${TRACKER_ID.source})\\)`, "g");

/** A `/**` or `/*!` block: tsc keeps both in a `.d.ts`, so both are hovers. */
const isJsdoc = (comment) => comment.type === "Block" && /^[*!]/.test(comment.value);

const leakRule = {
  meta: {
    type: "problem",
    docs: { description: "Keep tracker and process ids out of what an adopter reads" },
    schema: [
      {
        type: "object",
        properties: { comments: { enum: ["jsdoc", "all"] } },
        additionalProperties: false,
      },
    ],
    messages: {
      id: "{{id}} in {{where}}. An adopter reads this: say what it does instead.",
      copied: "{{id}} in {{where}}. An adopter copies this file whole, comments included: say what it does instead.",
    },
  },
  create(context) {
    const copied = context.options[0]?.comments === "all";
    const report = (node, text, where) => {
      const match = TRACKER_ID.exec(text);
      if (match) context.report({ loc: node.loc, messageId: copied ? "copied" : "id", data: { id: match[0], where } });
    };
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (isJsdoc(comment)) report(comment, comment.value, "a JSDoc block");
          else if (copied) report(comment, comment.value, "a comment");
        }
      },
      Literal(node) {
        if (typeof node.value === "string") report(node, node.value, "a string");
      },
      TemplateElement(node) {
        // The text an adopter reads: `\nFIX-1` raw has no word boundary before
        // `FIX`. `cooked` is null for an invalid escape in a tagged template.
        report(node, node.value.cooked ?? node.value.raw, "a template literal");
      },
      JSXText(node) {
        report(node, node.value, "JSX text");
      },
    };
  },
};

const commentRule = {
  meta: {
    type: "problem",
    docs: { description: "Keep tracker and process ids out of code comments, but for TODO(<id>)" },
    schema: [],
    messages: {
      id: "{{id}} in a comment. A pointer tells a reader nothing: say what the code does, or mark an open follow-up `TODO(FIX-123)`.",
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (isJsdoc(comment)) continue;
          const match = TRACKER_ID.exec(comment.value.replace(TODO_ID, ""));
          if (match) context.report({ loc: comment.loc, messageId: "id", data: { id: match[0] } });
        }
      },
    };
  },
};

/** The plugin, registered as `fsd` in `eslint.config.mjs`. */
export default { rules: { "no-tracker-ids": leakRule, "no-tracker-id-comments": commentRule } };
