/**
 * Packs the plugin in `folder` and adds it to a Workstation folder, through the exported plugin
 * functions, in a process of its own (it reads the trust under `HOME`).
 *
 *   tsx install.mts <plugin folder> <out folder> <working root>
 */
import { addPlugin, packPlugin } from "@flow-state-dev/app/host";

const [folder, out, workingRoot] = process.argv.slice(2) as [string, string, string];
const packed = await packPlugin(folder, out);
const ended = await addPlugin(packed.file, { workingRoot, scope: "folder", principals: "single", allow: () => true });
if (!("added" in ended) || ended.added !== true) throw new Error(`not added: ${JSON.stringify(ended)}`);
