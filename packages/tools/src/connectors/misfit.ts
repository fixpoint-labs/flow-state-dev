/** What a service's input schema says is wrong with a call, for `defineConnector` to check before it asks the user. */
import { Validator, type Schema, type SchemaDraft } from "@cfworker/json-schema";

/** Keywords left out. The first three take a regular expression or a format, the others turn a looser schema into a stricter one. */
const LEFT_OUT = new Set(["pattern", "patternProperties", "format", "not", "if", "maxContains", "unevaluatedProperties", "unevaluatedItems"]);
/** Keywords whose value names schemas by keys of the service's own, so a property called `pattern` is kept. */
const NAMED = new Set(["properties", "$defs", "definitions", "dependentSchemas", "dependencies"]);

/**
 * The schema with everything left out that isn't checked, never refusing what the whole one takes. The service writes
 * the schema and the model the text, so a `pattern` could hold up the host for minutes: none is ever run. A `format`,
 * such as `uuid`, is a note by default, and a connector's own `run` may take a wider one. With those gone, two sides of
 * a `oneOf` can look alike, so one that fits is enough.
 */
function loosened(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(loosened);
  if (typeof schema !== "object" || schema === null) return schema;
  return Object.fromEntries(
    Object.entries(schema).flatMap(([key, value]): [string, unknown][] => {
      if (LEFT_OUT.has(key) || (key === "additionalProperties" && "patternProperties" in schema) || (key === "oneOf" && "anyOf" in schema)) return [];
      if (key === "const" || key === "enum") return [[key, value]];
      if (NAMED.has(key) && typeof value === "object" && value !== null) return [[key, Object.fromEntries(Object.entries(value).map(([name, own]) => [name, loosened(own)]))]];
      return [[key === "oneOf" ? "anyOf" : key, loosened(value)]];
    }),
  );
}

/** The rules of the draft a schema names. Draft 6 reads as 7 does. */
function draftOf($schema: unknown): SchemaDraft {
  const named = /draft-0?([467])\b|(2019-09)/.exec(String($schema));
  return named === null ? "2020-12" : named[1] === "4" ? "4" : named[2] === undefined ? "7" : "2019-09";
}

/**
 * What is wrong with `args` by the JSON Schema the model was given, or undefined. The `additionalProperties`
 * at its top is the MCP client's own, not the service's, so it isn't held against a call. A schema that can't be
 * checked refuses nothing: the service has the last word.
 */
export function misfit(schema: Record<string, unknown> | undefined, args: Record<string, unknown>): string | undefined {
  if (schema === undefined) return undefined;
  const { additionalProperties: _client, ...own } = schema;
  try {
    const { valid, errors } = new Validator(loosened(own) as Schema, draftOf(own.$schema), false).validate(args);
    return valid ? undefined : errors.slice(0, 10).map(({ instanceLocation, error }) => `- ${instanceLocation}: ${error}`).join("\n");
  } catch {
    return undefined;
  }
}
