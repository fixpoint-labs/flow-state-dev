/**
 * Calls the exported plugin functions in a process of its own, so a control's
 * patch applies to them as they load. Prints one JSON line: `{ ok, result }`
 * or `{ ok: false, error }`.
 *
 *   tsx driver.mts pack <plugin folder> <out folder>
 *   tsx driver.mts add <source> <working root> <folder|user>
 *
 * `add` allows whatever it is shown; the shown tree is in the result.
 */
import { addPlugin, packPlugin, type PluginShown } from "@flow-state-dev/app/host";

const [op, a, b, c] = process.argv.slice(2);
try {
  let result: unknown;
  if (op === "pack") result = await packPlugin(a!, b!);
  else if (op === "add") {
    let shown: PluginShown | undefined;
    const added = await addPlugin(a!, { workingRoot: b!, principals: "single", scope: c as "folder" | "user", allow: (tree) => ((shown = tree), true) });
    result = { ...added, shown };
  } else throw new Error(`unknown op "${op}"`);
  console.log(JSON.stringify({ ok: true, result }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: (error as Error).message }));
}
