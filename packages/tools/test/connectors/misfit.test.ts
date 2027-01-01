import { describe, expect, it } from "vitest";
import { misfit } from "../../src/connectors/misfit";

const field = (own: unknown, rest = {}) => ({ type: "object", properties: { value: own }, ...rest });

describe("what a service's schema says is wrong with a call", () => {
  it("names a missing or wrong argument, also one called like a keyword", () => {
    expect(misfit(field({ type: "string" }, { required: ["value"] }), {})).toContain("value");
    expect(misfit({ type: "object", properties: { pattern: { type: "string" } } }, { pattern: 3 })).toContain("#/pattern");
    expect(misfit(field({ oneOf: [{ type: "string" }, { type: "null" }] }), { value: 3 })).toContain("#/value");
  });

  it("never runs a service's regular expression, which could hold up the host", () => {
    const slow = { type: "string", pattern: "(a+)+$" };
    const text = `${"a".repeat(40)}!`;
    const schemas = [
      field(slow),
      field({ $ref: "#/$defs/slow" }, { $defs: { slow } }),
      // A property with a keyword's name must not hide the pattern under it.
      { type: "object", properties: { value: { type: "object", properties: { const: slow, enum: slow } } } },
      { type: "object", patternProperties: { "(a+)+$": { type: "string" } }, propertyNames: slow },
    ];
    const args = [{ value: text }, { value: text }, { value: { const: text, enum: text } }, { [text]: "x" }];
    schemas.forEach((schema, i) => expect(misfit(schema, args[i]!)).toBeUndefined());
  }, 5_000);

  it("doesn't refuse a call for what it leaves unchecked", () => {
    expect(misfit(field({ type: "string", format: "uuid" }), { value: "ENG-1" })).toBeUndefined();
    expect(misfit(field({ oneOf: [{ type: "string", format: "date" }, { type: "string", format: "date-time" }] }), { value: "2027-01-01" })).toBeUndefined();
    expect(misfit(field({ type: "string", not: { pattern: "^x" } }), { value: "y" })).toBeUndefined();
    expect(misfit(field({ type: "object", patternProperties: { "^x-": {} }, additionalProperties: false }), { value: { "x-a": 1 } })).toBeUndefined();
  });

  it("keeps a fixed value whole, and reads a draft 6 schema by its own rules", () => {
    expect(misfit(field({ const: { format: "csv" } }), { value: { format: "csv" } })).toBeUndefined();
    const draft6 = { $schema: "http://json-schema.org/draft-06/schema#", definitions: { s: { type: "string" } }, ...field({ $ref: "#/definitions/s", maxLength: 1 }) };
    expect(misfit(draft6, { value: "abc" })).toBeUndefined();
  });
});
