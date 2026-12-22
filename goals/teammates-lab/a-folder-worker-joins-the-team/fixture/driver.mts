/**
 * Packs the fixture plugin and adds it to a scope, through the exported plugin functions, in a
 * process of its own. Prints one JSON line: `{ ok, result }` or `{ ok: false, error }`.
 *
 *   tsx driver.mts pack <plugin folder> <out folder>
 *   tsx driver.mts add <archive> <working root> <folder|user>
 *
 * `add` allows the tree it is shown, as a person answering yes would.
 */
import { addPlugin, packPlugin } from "@flow-state-dev/app/host";

const [op, a, b, c] = process.argv.slice(2);
try {
  let result: unknown;
  if (op === "pack") result = await packPlugin(a!, b!);
  else if (op === "add") result = await addPlugin(a!, { workingRoot: b!, principals: "single", scope: c as "folder" | "user", allow: () => true });
  else throw new Error(`unknown op "${op}"`);
  console.log(JSON.stringify({ ok: true, result }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: (error as Error).message }));
}
