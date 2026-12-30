/**
 * `install.sh` over a server that runs the older `teammates` service: the team stays where it is, its
 * password and settings carry over, and the new service takes the old one's place.
 *
 * Run with the system folders pointed at a temp one, and stand-ins on PATH for what changes the machine.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const INSTALL = fileURLToPath(new URL("../../deploy/install.sh", import.meta.url));
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function server() {
  const root = mkdtempSync(join(tmpdir(), "workstation-install-"));
  roots.push(root);
  const file = (path: string, text: string, mode = 0o644) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
    chmodSync(join(root, path), mode);
  };
  const stub = (name: string, body = "exit 0") => file(`bin/${name}`, `#!/bin/sh\n${body}\n`, 0o755);
  stub("id", 'if [ "$1" = -u ]; then echo 0; fi');
  stub("runuser", 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"');
  stub("npm", `mkdir -p node_modules/.bin; cp "${root}/bin/flow-state" node_modules/.bin/flow-state`);
  stub("flow-state", 'case "$1" in init) mkdir -p "$2/.flow-state"; echo "{}" > "$2/.flow-state/settings.json" ;; hash-password) cat >/dev/null; echo scrypt:new ;; --version) echo 1 ;; esac');
  for (const name of ["chown", "useradd", "systemctl"]) stub(name, `echo "${name} $*" >> "${root}/ran"`);
  for (const dir of ["etc/systemd/system", "run/systemd/system", "usr/local/bin"]) mkdirSync(join(root, dir), { recursive: true });
  const script = readFileSync(INSTALL, "utf8").replaceAll(/(?<![\w}])\/(etc|opt|var\/lib|run\/systemd|usr\/local\/bin)(?=\/)/g, `${root}/$1`);
  file("install.sh", script);
  return {
    root,
    file,
    read: (path: string) => readFileSync(join(root, path), "utf8"),
    run: () => spawnSync("bash", [join(root, "install.sh")], { env: { PATH: `${join(root, "bin")}:${process.env.PATH}` }, encoding: "utf8", timeout: 60_000 }),
  };
}

describe("install.sh", () => {
  it("takes over from the older service, keeping its folder, user, password and settings, on the next run too", () => {
    const { root, file, read, run } = server();
    file("var/lib/teammates/app/.flow-state/settings.json", '{"mine":true}');
    file("etc/teammates/serve.env", "TEAMMATES_ALLOW_HTTP=1\nTEAMMATES_PASSWORD_HASH=scrypt:mine\n"); // retired-name-refusal
    file("etc/systemd/system/teammates.service", "old");
    for (let time = 0; time < 2; time++) {
      const ran = run();
      expect(ran.stderr).toBe("");
      expect(ran.status).toBe(0);
      expect(ran.stdout).not.toContain("Sign-in password:");
      expect(read("etc/workstation/serve.env")).toBe("WORKSTATION_ALLOW_HTTP=1\nWORKSTATION_PASSWORD_HASH=scrypt:mine\n");
      expect(read("etc/systemd/system/workstation.service")).toContain(`serve ${root}/var/lib/teammates/app --port 8080`);
      expect(read("etc/systemd/system/workstation.service")).toContain("User=teammates");
    }
    expect(read("var/lib/teammates/app/.flow-state/settings.json")).toBe('{"mine":true}');
    expect(existsSync(join(root, "etc/systemd/system/teammates.service"))).toBe(false);
    expect(read("ran").match(/disable --now teammates/g)).toHaveLength(1);
    expect(read("ran").indexOf("disable --now teammates")).toBeLessThan(read("ran").indexOf("restart workstation"));
  });

  it("makes a folder, user and password of its own where there was no older one", () => {
    const { read, run } = server();
    const ran = run();
    expect(ran.status).toBe(0);
    expect(ran.stdout).toContain("Sign-in password:");
    expect(read("etc/workstation/serve.env")).toContain("WORKSTATION_PASSWORD_HASH=scrypt:new");
    expect(read("etc/systemd/system/workstation.service")).toContain("User=workstation");
  });
});
