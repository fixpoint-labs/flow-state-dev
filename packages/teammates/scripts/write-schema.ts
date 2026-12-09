/**
 * Writes `teammates.schema.json`, the JSON Schema of `teammates.json`, from the settings' zod schema,
 * so an editor completes and checks the file. `test/settings.test.ts` fails when the committed file
 * and the schema differ.
 */
import { writeFileSync } from "node:fs";
import { settingsJsonSchema } from "../server/settings-json-schema.ts";

writeFileSync(new URL("../teammates.schema.json", import.meta.url), `${JSON.stringify(settingsJsonSchema(), null, 2)}\n`);
