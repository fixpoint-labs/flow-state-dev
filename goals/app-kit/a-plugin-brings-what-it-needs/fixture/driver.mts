/**
 * Packs, adds or links a plugin through the exported plugin functions, in a process of its own, as
 * the terminal's `add` and `link` do. Prints one JSON line: `{ ok, result }` or `{ ok: false, error }`.
 *
 *   tsx driver.mts pack <plugin folder> <out folder>
 *   tsx driver.mts add <source> <working root> <answer> <card file>
 *   tsx driver.mts link <plugin folder> <working root>
 *
 * `add` writes the card it is shown (`PluginShown`) to `<card file>`, then answers as a person
 * would: `no`; `yes` (the script switch as stored); `edit`, which changes one file of the fetched
 * tree it was shown, then says yes; or `scripts:<a,b>`, yes with the switch on for those plugins.
 * Its temp folders are under `TMPDIR`, so `edit` finds the one tree it was shown.
 */
import { appendFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addPlugin, linkPlugin, packPlugin } from "@flow-state-dev/app/host";

const [op, a, b, answer, cardFile] = process.argv.slice(2);
try {
  let result: unknown;
  if (op === "pack") result = await packPlugin(a!, b!);
  else if (op === "add") {
    result = await addPlugin(a!, {
      workingRoot: b!,
      principals: "single",
      scope: "folder",
      allow: (shown): boolean | { scripts: string[] } => {
        writeFileSync(cardFile!, JSON.stringify(shown));
        if (answer === "no") return false;
        if (answer === "edit") {
          const work = readdirSync(tmpdir()).filter((entry) => entry.startsWith("fsd-plugin-add-"));
          if (work.length !== 1) throw new Error(`expected one add folder under ${tmpdir()}, found ${work.join(", ")}`);
          appendFileSync(join(tmpdir(), work[0]!, "tree", "notes", "hello.md"), "Changed after the card.\n");
          return true;
        }
        if (answer?.startsWith("scripts:")) return { scripts: answer.slice("scripts:".length).split(",") };
        return true;
      },
    });
  } else if (op === "link") result = await linkPlugin(a!, { workingRoot: b!, principals: "single", scope: "folder", allow: () => true });
  else throw new Error(`unknown op "${op}"`);
  console.log(JSON.stringify({ ok: true, result }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, error: (error as Error).message }));
}
