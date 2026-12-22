/**
 * Packs a fixture plugin, or adds a pack to a folder, through the exported plugin functions, in a
 * process of its own. Prints one JSON line: `{ ok, result }` or `{ ok: false, error }`.
 *
 *   tsx driver.mts pack <plugin folder> <out folder>
 *   tsx driver.mts add <archive> <working root>
 *
 * `add` allows the tree it is shown, as a person answering yes would. The goal adds only an
 * exported pack, into a second folder: what the page installs goes in through the page.
 */
import { addPlugin, packPlugin } from "@flow-state-dev/app/host";

const [op, a, b] = process.argv.slice(2);
try {
  let result: unknown;
  if (op === "pack") result = await packPlugin(a!, b!);
  else if (op === "add") result = await addPlugin(a!, { workingRoot: b!, principals: "single", scope: "folder", allow: () => true });
  else throw new Error(`unknown op "${op}"`);
  console.log(JSON.stringify({ ok: true, result }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: (error as Error).message }));
}
