/**
 * `fsd/plugin-stored-names`: what a plugin stores starts with the plugin's name.
 *
 * Every user's records of one scope share one space of names, so two plugins
 * that both store `notes` read and write one record. In a plugin's `kit/`,
 * each `defineResource` says `ref: "<plugin>/<thing>"` and each
 * `defineResourceCollection` says `pattern: "<plugin>/<things>/*"`, written out
 * in the call. A collection at `<plugin>/*` is refused too: its list would hold
 * the plugin's single records.
 *
 * `shared` names the records of Workstation or a package that a plugin may
 * declare to read them.
 */

/** The plugins this repo ships and the ones an author copies. */
export const PLUGIN_KITS = {
  files: ["plugins/*/kit/**/*.ts", "examples/plugins/*/kit/**/*.ts"],
  ignores: ["**/*.test.ts"],
};

const MAKERS = { defineResource: "ref", defineResourceCollection: "pattern" };

/** The value of a plain string, or `undefined` for anything worked out at run time. */
const literal = (node) =>
  node?.type === "Literal" && typeof node.value === "string"
    ? node.value
    : node?.type === "TemplateLiteral" && node.expressions.length === 0
      ? node.quasis[0].value.cooked
      : undefined;

const rule = {
  meta: {
    type: "problem",
    docs: { description: "Start what a plugin stores with the plugin's name" },
    schema: [
      {
        type: "object",
        properties: { shared: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      name: '{{maker}} in the plugin "{{plugin}}" needs `{{field}}: "{{plugin}}/{{example}}"`, written out in this call. Another plugin\'s data could land on a name without it.',
    },
  },
  create(context) {
    const plugin = /(?:^|\/)plugins\/([^/]+)\/kit\//.exec(context.filename.replaceAll("\\", "/"))?.[1];
    if (plugin === undefined) return {};
    const shared = new Set(context.options[0]?.shared ?? []);
    const good = { ref: new RegExp(`^${plugin}/[^/*[]`), pattern: new RegExp(`^${plugin}/[^/*[]+/`) };
    return {
      CallExpression(node) {
        const maker = node.callee.type === "Identifier" ? node.callee.name : undefined;
        if (maker === undefined || !Object.hasOwn(MAKERS, maker)) return;
        const field = MAKERS[maker];
        const given = node.arguments[0]?.type === "ObjectExpression" ? node.arguments[0].properties : [];
        const name = literal(given.find((one) => one.type === "Property" && !one.computed && (one.key.name ?? one.key.value) === field)?.value);
        if (name !== undefined && (good[field].test(name) || shared.has(name))) return;
        context.report({ node: node.callee, messageId: "name", data: { maker, plugin, field, example: field === "ref" ? "settings" : "notes/*" } });
      },
    };
  },
};

export default { rules: { "plugin-stored-names": rule } };
