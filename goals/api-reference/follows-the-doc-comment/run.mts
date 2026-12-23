/**
 * Goal: api-reference › it follows the doc comment.
 *
 * A changed doc comment on a published export changes the built API reference, with no page
 * edited by hand. Model-free: real path, no LLM.
 *
 * In a scratch copy of the tree (a detached `git worktree` of the commit under test, sharing
 * this checkout's installed dependencies), it:
 *   a. adds a marker sentence to the doc comment of one root export in each of the 27
 *      sections, runs the site build the way CI's reference build does
 *      (`FSD_API_REFERENCE=1 docusaurus build`, which builds the packages' types itself),
 *      and reads each section's built root page, as HTML, for its marker;
 *   b. deletes one package's published entry declaration and runs the build again: it must
 *      fail, and its output must name that package.
 * Nothing it does touches this checkout's files.
 *
 *   pnpm tsx goals/api-reference/follows-the-doc-comment/run.mts
 *   GOAL_CONTROL=main pnpm tsx goals/api-reference/follows-the-doc-comment/run.mts
 *     the same check against `origin/main` (GOAL_BASE to name another ref), which has no
 *     generator: it must FAIL `a:carries-the-edited-sentence` on 27 of 27, and
 *     `b:fails-naming-the-package`.
 *
 * Built on the goal DSL: setup cuts the scratch tree under the goal's scratch folder and
 * marks the comments (the tree's removal deferred), then legs a and b. `--list` prints them and the control's tags.
 *
 * The commit under test is HEAD: commit before running it.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { workspaceManifests } from "../../../scripts/workspace-members.mjs";
import { loadFixture, REPO_ROOT, RUN_STAMP } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

interface Marked {
  slug: string;
  file: string;
  name: string;
  kind: "function" | "interface" | "type";
}
const fixture = loadFixture<{ exports: Marked[]; unreadable: { slug: string; name: string; remove: string } }>(
  import.meta.url,
  "markers.json",
);

/** Where one run works, all under the goal's scratch: the commit under test, its scratch tree, and the built site. */
interface Paths {
  ref: string;
  scratch: string;
  tree: string;
  site: string;
}

const markerOf = (slug: string) => `Reference marker ${slug} ${RUN_STAMP.replace("_", "")} reads through.`;

/** A scratch tree of `ref` that resolves dependencies the way this checkout does. */
function scratchTree({ tree, ref }: Paths): void {
  execFileSync("git", ["worktree", "add", "--detach", tree, ref], { cwd: REPO_ROOT, stdio: "ignore" });
  // The store and root links are shared; each workspace folder's own links are copied, so a
  // workspace dependency (`../../core`) resolves inside the scratch tree, not here.
  symlinkSync(join(REPO_ROOT, "node_modules"), join(tree, "node_modules"));
  for (const folder of workspaceManifests(REPO_ROOT).map(dirname)) {
    const from = join(REPO_ROOT, folder, "node_modules");
    if (!existsSync(from) || !existsSync(join(tree, folder))) continue;
    cpSync(from, join(tree, folder, "node_modules"), {
      recursive: true,
      verbatimSymlinks: true,
      // A build cache would make the scratch build a warm one.
      filter: (src) => !src.startsWith(join(from, ".cache")),
    });
  }
}

/** Adds the marker as the first sentence of the doc comment directly above `name`'s declaration. */
function mark({ tree, ref }: Paths, { file, name, kind, slug }: Marked): string | undefined {
  const path = join(tree, file);
  if (!existsSync(path)) return `${slug}: ${file} is not in ${ref}`;
  const text = readFileSync(path, "utf8");
  const keyword = kind === "function" ? "(?:async\\s+)?function\\*?" : kind;
  const decl = new RegExp(`(/\\*\\*(?:(?!\\*/)[\\s\\S])*\\*/)(\\s*export\\s+(?:declare\\s+)?${keyword}\\s+${name}\\b)`);
  const m = decl.exec(text);
  if (!m) return `${slug}: no doc comment directly above \`export ${kind} ${name}\` in ${file}`;
  const comment = `/**\n * ${markerOf(slug)}\n *${m[1].slice(3)}`;
  writeFileSync(path, text.slice(0, m.index) + comment + m[2] + text.slice(m.index + m[0].length));
  return undefined;
}

/** Runs the site build in the scratch tree; returns its exit code and combined output, also kept in `<leg>.log`. */
function buildSite({ scratch, tree, site }: Paths, leg: string, env: Record<string, string>): { code: number; output: string; log: string } {
  rmSync(site, { recursive: true, force: true });
  const run = spawnSync("pnpm", ["exec", "docusaurus", "build", "--out-dir", site], {
    cwd: join(tree, "apps", "docs"),
    env: { ...process.env, FSD_API_REFERENCE: "1", ...env },
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  const output = `${run.stdout}\n${run.stderr}`;
  const log = join(scratch, `${leg}.log`);
  writeFileSync(log, output);
  return { code: run.status ?? 1, output, log };
}

/** Every HTML file under `dir`. */
function htmlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? htmlFiles(path) : name.endsWith(".html") ? [path] : [];
  });
}

/** The text a reader sees on a built page: tags, scripts and styles removed, entities decoded. */
function pageText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

await goal("api-reference › it follows the doc comment", { model: "n/a", issue: "FIX-2698" })
  // The same check on `origin/main` (or GOAL_BASE), which has no generator.
  .control("main", { mustFail: ["a:carries-the-edited-sentence", "b:fails-naming-the-package"] })
  .setup(({ control, scratch, defer }) => {
    const paths: Paths = {
      ref: control === "main" ? (process.env.GOAL_BASE ?? "origin/main") : "HEAD",
      scratch,
      tree: join(scratch, "tree"),
      site: join(scratch, "site"),
    };
    scratchTree(paths);
    defer(() => execFileSync("git", ["worktree", "remove", "--force", paths.tree], { cwd: REPO_ROOT, stdio: "ignore" }));
    const setup = fixture.exports.map((marked) => mark(paths, marked)).filter((e): e is string => e !== undefined);
    if (setup.length > 0) throw new Error(`setup: ${setup.join("; ")}`);
    return { paths };
  })
  .leg("a", "every section's built root page carries the sentence added to its comment", ({ paths, check, fail, over, evidence }) => {
    const { ref, site } = paths;
    const a = buildSite(paths, "a", {});
    check("site-builds", a.code === 0, `the build exited ${a.code}; its output is ${a.log}`);
    over("built site HTML pages", htmlFiles(site));
    let carried = 0;
    for (const { slug, name } of fixture.exports) {
      const page = join(site, "docs", "reference", "api", slug, "index.html");
      if (!existsSync(page)) {
        fail("carries-the-edited-sentence", `${slug}: no built page at docs/reference/api/${slug}/`);
        continue;
      }
      if (pageText(readFileSync(page, "utf8")).includes(markerOf(slug))) carried++;
      else fail("carries-the-edited-sentence", `${slug}: the page does not carry the sentence added to ${name}'s comment`);
    }
    evidence(
      `${ref}: ${carried} of ${fixture.exports.length} sections' built root pages carry their comment's marker ` +
        `(${fixture.exports.filter((e) => e.kind !== "function").map((e) => `${e.slug} · ${e.name}`).join(", ")} are types)`,
    );
  })
  .leg("b", "a package that can't be read fails the build, by name", ({ paths, fail, check, over, evidence }) => {
    // Leg a's build writes the declaration; run alone, there is nothing to delete and the check would prove nothing.
    const declaration = join(paths.tree, fixture.unreadable.remove);
    if (!existsSync(declaration)) {
      fail("fails-naming-the-package", `${fixture.unreadable.remove} is not there to delete: leg a's build writes it, so run leg b with leg a`);
      return;
    }
    // Types are not rebuilt, so the deleted declaration stays deleted.
    rmSync(declaration);
    const b = buildSite(paths, "b", { FSD_API_REFERENCE_SKIP_TYPES: "1" });
    over("build output lines", b.output.split("\n").filter((l) => l.trim() !== ""));
    if (b.code === 0) fail("fails-naming-the-package", `the build passed with ${fixture.unreadable.remove} deleted`);
    else check("fails-naming-the-package", b.output.includes(`cannot read ${fixture.unreadable.name}`), `the build failed without naming ${fixture.unreadable.name}; its output is ${b.log}`);
    evidence(`with ${fixture.unreadable.remove} deleted the build exits ${b.code} naming ${fixture.unreadable.name}`);
  })
  .run();
