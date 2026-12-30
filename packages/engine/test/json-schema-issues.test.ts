// FIX-3180: the one JSON Schema check. `location` stays the validator's pointer, which the resume
// route keys its errors by (unchanged), and `path` is the keys it names, unescaped, which the app
// kit's settings save names a field by.
import { describe, expect, it } from "vitest";
import { validateResumePayload } from "../src/routes/resume-routes";
import { jsonSchemaIssues } from "../src/utils/json-schema-issues";

const schema = { type: "object", properties: { "a/b": { type: "number" }, "c~d": { type: "number" }, age: { type: "number" } } };
const value = { "a/b": "x", "c~d": "y", age: "z" };

describe("jsonSchemaIssues", () => {
  it("keeps the pointer as given, and unescapes it into path segments", () => {
    const leaves = jsonSchemaIssues(schema, value).filter((issue) => issue.path.length > 0);
    expect(leaves.map((issue) => [issue.location, issue.path])).toEqual([
      ["#/a~1b", ["a/b"]],
      ["#/c~0d", ["c~d"]],
      ["#/age", ["age"]],
    ]);
  });

  it("leaves the resume route's error keys as the validator's pointers", () => {
    expect(Object.keys(validateResumePayload(schema, value)!)).toEqual(["#", "#/a~1b", "#/c~0d", "#/age"]);
  });
});
