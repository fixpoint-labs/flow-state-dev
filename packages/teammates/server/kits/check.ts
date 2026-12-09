/**
 * The kit check: what the next start would make of an app folder's kits, without starting. It runs
 * the start's own steps into a scratch folder: the kits loaded ({@link loadKits}: their `kit.json`
 * read, their team merged and its code loaded, their screens built), then the team built on them
 * with `openTeammates`, as a start builds it, so a worker file that names a tool or a capability the
 * team doesn't have, or a stray file in a kit's `workforce/`, is found here rather than at the
 * restart. The build reaches nothing outside the scratch folder: its store, coding runs and working
 * folder are there, its coding agents are scripted, it has no GitHub token, and it never listens.
 * Every problem names the kit file it came from, as `kits/<name>/…`, and nothing is written in the
 * app folder. `checkKits` (`load.ts`) runs it in a process of its own.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { errorText } from "@flow-state-dev/core/helpers";
import { openTeammates } from "../../host.mts";
import { ownWorkspace } from "../open.ts";
import { DATA_DIR, resolveSettings, SettingsError } from "../settings.ts";
import { loadKits, type KitCheck } from "./load.ts";
import { KitError, starterKit, STARTER_KIT, type InstalledKit } from "./manifest.ts";

/**
 * Check the app folder at `appDir` as its next start would load it. Kits named in `kits` that are
 * turned off are a problem too: a start wouldn't load them.
 */
export async function kitProblems(appDir: string, kits: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<KitCheck> {
  let settings;
  try {
    settings = resolveSettings(appDir, env);
  } catch (error) {
    if (error instanceof SettingsError) return { ok: false, problems: [error.message], kits: [] };
    throw error;
  }
  const problems = kits.filter((name) => settings.disabledKits.includes(name)).map((name) => `kits/${name} is turned off, so a restart won't load it. Turn it on in the Kits screen.`);
  const scratch = mkdtempSync(join(tmpdir(), "teammates-kit-check-"));
  let running: string[] = [];
  try {
    const { installed, team, screens } = await loadKits(settings.appDir, scratch, settings.disabledKits);
    running = installed.filter((kit) => !kit.builtIn).map((kit) => kit.manifest.name);
    // The scratch tree is named as a start's own, `.teammates/team`, where a person would look.
    const shown = (text: string) => inKits(settings.appDir, installed, team.explain(text).split(team.tree).join(join(DATA_DIR, "team")));
    for (const entry of Object.values(screens.urls)) if ("error" in entry) problems.push(shown(entry.error));
    try {
      const state = await openTeammates({
        tree: team.tree,
        generated: team.generated,
        kits: team.kits,
        store: join(scratch, "check.sqlite"),
        runsRoot: join(scratch, "runs"),
        workdir: ownWorkspace(scratch),
        model: settings.model,
        models: settings.models,
        userId: settings.user,
        // Scripted coding agents: the build asks no installed agent whether it is ready.
        scriptedHarnessStepMs: 60_000,
      });
      await state.dispose();
    } catch (error) {
      problems.push(shown(errorText(error)));
    }
  } catch (error) {
    const found = error instanceof KitError ? error.problems : [errorText(error)];
    problems.push(...found.map((problem) => inKits(settings.appDir, [], problem)));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return { ok: problems.length === 0, problems, kits: running };
}

/**
 * `text` with each path in the app folder or the merged tree written as the kit file it names:
 * `kits/<name>/…` for a kit in `kits/`, `starter/…` for the built-in team.
 */
function inKits(appDir: string, installed: readonly InstalledKit[], text: string): string {
  const out = text.split(appDir + sep).join("").split(starterKit().dir + sep).join(`${STARTER_KIT}${sep}`);
  // The workforce reader names a file by its path in the merged tree: the kit that brought it holds it under workforce/.
  return out.replace(/(?<![\w./-])((?:teams|org|blocks|flows)\/[^\s:"'`)]+)/g, (rel: string) => {
    const kit = installed.find((k) => k.workforceDir !== undefined && existsSync(join(k.workforceDir, rel)));
    return kit === undefined ? rel : `${kit.builtIn ? STARTER_KIT : `kits/${kit.manifest.name}`}/workforce/${rel}`;
  });
}
