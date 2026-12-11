---
"@flow-state-dev/app": minor
"@flow-state-dev/contracts": patch
---

A plugin gets a settings page in any app on the app kit, drawn from its `plugin.json` → `config` alone; the page never loads the plugin's code (FIX-3180).

- **The admin flow.** `appAdmin({ workingRoot, operator, kit?, dataRoot? })` (`@flow-state-dev/app/host`) builds the `app-admin` flow and the keys route beside it; an app's `start` hook gets one over its folder from `opened.admin({ operator })` and passes `flow` among its flows and `adapter` among its adapters. Only `operator` (a verified caller's `userId`) reads or changes anything: every view, action and the keys route refuse anyone else. Its `settings` view lists the app's own settings by scope, each plugin in the folder's scopes with its config and saved value (a folder plugin on an untrusted folder is listed as untrusted, nothing in it read), whether a settings or key file changed since start, and the last failed start. Its `saveSettings` action writes a plugin's `plugins.<name>` in the scope the plugin is installed in, checked against its config, or with no `plugin` the app's own kit key, checked by its kit's `config`. No save grants trust: a field marked `trustedOnly` saved to the folder applies only once `init` confirms it, and the save says so. Keys go through `POST /api/flows/app-admin-keys` (`{ scope?, keys: { NAME: value | null } }`): a model provider's or gateway's key, or one the app names, at most 4096 bytes, one that reads back from `.env` as written, written at mode 0600; the `keys` view says where each is set, never its value.
- **The page.** `PluginSettingsPage`, `SettingsStatus` and `useAppSettings` (`@flow-state-dev/app/react`). A string, number, boolean, enum, nested object or list of strings or numbers is a field; anything else (a union, a list of objects) is shown read-only with its `settings.json` key, and every value the page doesn't draw is saved back as it was.
- **`createAppCli({ defaultPort })`**: the port `start` listens on when `--port` names none. A `start` whose app fails to come up records what failed, and when, in the app's data folder, for the next start's Settings screen.
- Contracts: `analyzeSettingsSchema` (`@flow-state-dev/contracts/types/suspension`) classifies a settings schema field by field.

Docs: extend the app kit's story page with *A plugin's settings page*: the `config` field, where values land, who may save, the untrusted case.
