/**
 * POC (throwaway, FIX-3259): the real Teammates server over the folder this process runs in,
 * built by the same start hook `teammates start` uses (`teammatesApp`), with two in-process
 * overrides and nothing else: the scripted model, and every coding agent on the scripted harness.
 * `fsdev dev --config` serves it.
 */
import { teammatesApp } from "../../../../../packages/teammates/server/app.ts";
import { openTeammatesFolder } from "../../../../../packages/teammates/server/kit.ts";
import { demoModels } from "./script.mts";

const opened = await openTeammatesFolder();

export default await teammatesApp(opened, {
  modelResolver: process.env.DEMO_CONTROL === "no-script" ? undefined : (demoModels() as never),
  scriptedHarnessStepMs: 500,
});
