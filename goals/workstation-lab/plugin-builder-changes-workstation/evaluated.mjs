/**
 * The marker a plugin's module leaves when it is first evaluated, written by the served process
 * itself: loaded through `NODE_OPTIONS=--import <this file>` into `flow-state start` and every
 * server it restarts, it registers a load hook that appends to `GOAL_EVALUATED` each module the
 * process loads from a plugin draft, the preview slot or an installed plugin. A load is the step
 * just before evaluation, so a staged plugin whose module never appears here never ran. Nothing
 * here touches the plugin's files, so the draft and `plugins/` are only ever what Workstation wrote.
 */
import { appendFileSync } from "node:fs";
import { register } from "node:module";
import { isMainThread } from "node:worker_threads";

/** Where a plugin's code sits on its way to running: its draft, the preview slot, and `plugins/`. */
const PLUGIN_CODE = /\/\.flow-state\/(data\/\.plugin-drafts\/|data\/\.plugin-stage|plugins\/)/;

let file = "";

/** Receives the marker file from `register`. */
export async function initialize(data) {
  file = data.file;
}

export async function load(url, context, nextLoad) {
  const loaded = await nextLoad(url, context);
  if (file !== "" && url.startsWith("file:") && PLUGIN_CODE.test(decodeURIComponent(new URL(url).pathname))) appendFileSync(file, `${url}\n`);
  return loaded;
}

const marker = process.env.GOAL_EVALUATED;
if (isMainThread && marker !== undefined && marker !== "") register(import.meta.url, { data: { file: marker } });
