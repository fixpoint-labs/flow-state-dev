/** `teammates.json`'s JSON Schema, from the settings' zod schema: what `teammates.schema.json` holds. */
import { zodToJsonSchema } from "zod-to-json-schema";
import { settingsSchema } from "./settings.ts";

/** The JSON Schema of `teammates.json`. */
export function settingsJsonSchema(): object {
  return { ...zodToJsonSchema(settingsSchema, { target: "jsonSchema7", $refStrategy: "none" }), title: "Teammates app settings" };
}
