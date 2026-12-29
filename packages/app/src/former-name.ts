/**
 * What an app that changed its name does with a folder its old name wrote, once, when it opens the
 * folder: the settings section and the data folder under the old name are renamed to the new one, and
 * what the operator confirmed stays confirmed. Nothing reads the old name after that. The variables
 * named after the app are `renameLaunchVariables`' (`keys.ts`).
 */
import { existsSync, lstatSync, renameSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { SETTINGS_FILE, flowStateDataPath } from "@flow-state-dev/core/flow-state-dir";
import { hostUserFolder, scopeFolderOf } from "./scopes";
import { readSettingsFile, replaceSettingsText, settingsFileIsLink } from "./settings";
import { renameTrustedKey } from "./trust";

/** The name an app had before, as `createAppCli` and `openAppFolder` take it. */
export interface FormerName {
  /** The old name: its settings section, its data folder, and the prefix of its variables. */
  readonly name: string;
  /** The folder the old name opened by default, still opened when the new default isn't an app folder yet. */
  readonly defaultFolder?: string;
}

/** Whether `workingRoot` or the user's own folder still holds something under the old name: what the next `start` renames. */
export function holdsFormerName(workingRoot: string, app: string, former: string): boolean {
  return sectionWaits(hostUserFolder(), app, former) || sectionWaits(folderScope(workingRoot), app, former) || dataWaits(workingRoot, app, former);
}

/**
 * Rename what `former` left in `workingRoot`'s `.flow-state/` and in the user's own, to `app`. The new
 * name's section or data folder, when there is one, is kept and the old one left as it is. The old data
 * folder's path stays as a link to the new one, since run records and git worktrees hold it.
 *
 * A `settings.json` that is a link is left alone, and named through `write`.
 *
 * @throws SettingsError when a settings file that isn't a link isn't a JSON object, as opening the folder does.
 */
export async function renameFormerFolder(o: { workingRoot: string; app: string; former: string; configSchema: unknown; write: (line: string) => void }): Promise<void> {
  const { app, former } = o;
  for (const folder of new Set([hostUserFolder(), folderScope(o.workingRoot)])) {
    if (!sectionWaits(folder, app, former)) continue;
    if (settingsFileIsLink(folder)) {
      o.write(`${join(folder, SETTINGS_FILE)} is a link, so its "${former}" section wasn't renamed and isn't read. Rename it to "${app}" yourself.`);
      continue;
    }
    await replaceSettingsText(folder, () => {
      // Read again under the lock: another start may have renamed it.
      if (!sectionWaits(folder, app, former)) return undefined;
      const settings = readSettingsFile(folder);
      return `${JSON.stringify(Object.fromEntries(Object.entries(settings).map(([key, value]) => [key === former ? app : key, value])), null, 2)}\n`;
    });
  }
  await renameTrustedKey(o.workingRoot, { kitName: app, configSchema: o.configSchema }, former);
  if (dataWaits(o.workingRoot, app, former)) {
    const from = flowStateDataPath(o.workingRoot, former);
    const to = flowStateDataPath(o.workingRoot, app);
    renameSync(from, to);
    symlinkSync(app, from, "dir");
  }
}

const folderScope = (workingRoot: string): string => scopeFolderOf({ workingRoot, principal: null }, "folder")!;

/** Whether `folder`'s settings hold the old name's section and not the new one's. A linked file that can't be read holds none: opening the folder ignores it, so it mustn't stop a start. */
function sectionWaits(folder: string, app: string, former: string): boolean {
  let settings: Record<string, unknown>;
  try {
    settings = readSettingsFile(folder);
  } catch (error) {
    if (settingsFileIsLink(folder)) return false;
    throw error;
  }
  return Object.hasOwn(settings, former) && !Object.hasOwn(settings, app);
}

/** Whether the old data folder is there, a real folder, and the new one isn't. */
function dataWaits(workingRoot: string, app: string, former: string): boolean {
  return !existsSync(flowStateDataPath(workingRoot, app)) && lstatSync(flowStateDataPath(workingRoot, former), { throwIfNoEntry: false })?.isDirectory() === true;
}
