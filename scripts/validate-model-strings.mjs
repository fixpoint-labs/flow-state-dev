#!/usr/bin/env node
/**
 * Reject removed model-configuration syntax, and direct model ids spelled in a
 * form the provider does not serve, in prose and examples (FIX-1126, FIX-1495).
 *
 * `preset/*` model strings and the `presets` resolver option were removed in
 * favour of intents. Neither deprecates, and neither falls back: a `preset/*`
 * string names a provider that does not exist, and a `presets` option is never
 * read. A doc page that still teaches one is handing the reader code that
 * fails, and the failure lands on their first run, which is the worst place
 * we can put it.
 *
 * The removal shipped and the docs kept teaching the old syntax for months
 * with nothing to notice. This script is what notices.
 *
 * ## What this checks, and what it does not
 *
 * **It checks everything authored in this repo except the individual files
 * whose job is to name the removed syntax.** The scanned surface is defined by what is
 * *excluded*, not by a list of roots that are included — see `isScannedPath`.
 * Anything a person reads, an agent copies, or a runtime executes is in.
 *
 * **That exclusion is a set of files, never a tree.** A file is out only when
 * naming the rejected syntax in quotes *is its job* — the parser that throws on
 * it, the tests that pin the throw, this script that matches it. Everything
 * else is in, ordinary package source included, because a `model: "preset/…"`
 * there is executable configuration that throws on someone's first run. That
 * is the whole rule; extend the list by it, and write the argument beside the
 * entry rather than leaving it for a reviewer to reconstruct.
 *
 * `scripts/` is in scope under that rule, so a future sibling guard that needs
 * to quote the removed syntax has to be added deliberately.
 *
 * **It does not compile doc examples.** A quoted model string is the shape
 * that broke, and it is the shape this catches. An example can still be wrong
 * in a way no textual rule sees.
 *
 * ## The rules
 *
 * Two, because the two removed surfaces fail in different shapes and a rule
 * for one provably misses the other — a scan for `preset/` alone left
 * `apps/docs/docs/api/server.md` teaching `presets: { fast: … }`, which
 * contains no such substring.
 *
 *   "preset/small"                     a quoted model string
 *   createModelResolver({ presets: … }) the removed resolver option
 *
 * A third rule is not about removed syntax but fails the same way, on the
 * reader's first run: a direct Anthropic id spelled with a dot.
 *
 *   "anthropic/claude-haiku-4.5"       a direct id in the gateway's spelling
 *
 * The resolver hands a direct model id to the provider unchanged, and
 * Anthropic spells its ids with hyphens (`claude-haiku-4-5`). The Vercel
 * gateway spells the same model with a dot, so the dotted form is correct
 * behind `vercel:` and an unknown model behind a bare `anthropic/` or a pinned
 * `anthropic:`. The rule is textual rather than a catalog of valid ids on
 * purpose: every id in Anthropic's current catalog is hyphen-only, so "no dot
 * in the version" holds without a list that goes stale with each release. It
 * matches only a quote directly before `anthropic`, so a `vercel:` or
 * `openrouter:` prefix, where the dot is right, never fires it.
 *
 * A fourth rule rejects the removed `gateway/provider/model` form (FIX-1495).
 * A named route is spelled with a colon now, the way AI SDK's provider
 * registry spells it, and the old form throws on the reader's first run.
 *
 *   "vercel/openai/gpt-5.4"            write "vercel:openai/gpt-5.4"
 *
 * It fires only when the first segment is a gateway or provider name the
 * resolver knows, so a path (`"/vercel/sandbox"`, `"@vercel/sdk/…"`) never
 * does, and neither does a harness model id (`"gpt-5.6-sol"`), which is a
 * different grammar that never reaches the resolver. Unlike the others it
 * counts backticks as quotes, since a template literal is executable; the
 * docs name the removed form in a bare fence instead. And it alone does not
 * read retained history (see `isRetainedHistory`).
 *
 * **Quoted, deliberately.** Naming `preset/*` as a rejected value is true and
 * has to stay sayable: `fundamentals/models.md` carries the migration table
 * and `custom-model-resolver.md` lists it among disallowed values. Those write
 * it in backticks or bare inside a fence. Only a quoted string reads as "call
 * this", so only a quoted string is an error.
 *
 * Exits non-zero with the offending sites and the fix. No dependencies, so CI
 * runs it without an install.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

const SCAN_EXTENSIONS = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|md|mdx)$/;

/**
 * Trees we did not author, plus working copies of the repo itself.
 *
 * `.docusaurus` matters as much as the rest: it caches page content as JSON
 * and TS, so a stale build of a page fixed since would report a violation
 * nobody can fix in source. `.claude` holds agent worktrees — full checkouts
 * whose files would be scanned a second time under a different path.
 */
const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "build",
  ".next",
  ".turbo",
  ".docusaurus",
  ".git",
  ".claude",
  "coverage",
]);

/**
 * The rejection's own implementation — the files the header's rule excludes.
 * Add one only by that rule, and say why beside the entry.
 */
const REJECTION_IMPL_FILES = new Set([
  // The guard, and the test pinning its rules. That test has to stay listed
  // for a second reason: the `presets-option` rule fires on its own test
  // titles (`it("ignores a presets: key…")`) and on its negative-case
  // fixtures, so dropping it makes the guard fail on the test that proves the
  // guard works.
  "scripts/validate-model-strings.mjs",
  "packages/core/test/model-strings-check.test.ts",
  // The tests that pin the slash multi-hop form's rejection: they quote the
  // removed form because asserting that it throws is their whole job.
  "packages/core/test/models/slash-multi-hop-rejection.test.ts",
  // Pins that Teammates turns the dotted Anthropic id into the one Anthropic
  // serves, so it has to quote the dotted form as its input.
  "packages/teammates/test/app-folder/direct-providers.test.ts",
  // The Models Gallery reads OpenRouter's and Vercel's public lists, which spell
  // Anthropic's ids with a dot: these tests' input is those lists as they come.
  "packages/teammates/test/example-models-gallery-plugin.test.ts",
  "packages/teammates/test/example-models-gallery-ui.test.tsx",
  // Pins that a gateway model, which reports the dotted Anthropic id, still
  // gets the thinking binding, so it has to quote the dotted form as its input.
  "packages/core/test/models/thinking-binding.test.ts",
]);

/**
 * Retained history: dated records the slash multi-hop rule does not read.
 *
 * This is a tree, which the header's rule otherwise forbids, so the argument
 * goes here. `specs/` and `docs/internal/archive/` are reviewed design history
 * and archived release notes (BP-037). A string there records what a spec
 * decided or a release shipped on its date; rewriting it to the colon form
 * would falsify the record, and nothing there is executed by an app. Only the
 * slash multi-hop rule skips them: the older rules keep their surface.
 */
const RETAINED_HISTORY_PREFIXES = ["specs/", "docs/internal/archive/"];

/** Whether a repo-relative path is retained history (see above). */
export function isRetainedHistory(relPath) {
  const norm = relPath.split("\\").join("/");
  return RETAINED_HISTORY_PREFIXES.some((prefix) => norm.startsWith(prefix));
}

/**
 * Whether one repo-relative path is inside the scanned surface.
 *
 * **Defined by exclusion, deliberately.** The first version of this guard
 * enumerated the roots that were *in*, and that enumeration was wrong twice:
 * it missed `.agents` (a skill is a template an agent copies, so a stale
 * `preset/*` there keeps writing the removed syntax into new blocks) and then
 * `apps/kitchen-sink` (a reference app whose flows execute real model
 * configuration, where a bad string is a runtime throw, not a stale page).
 *
 * Two misses in one list is a property of the list. An inclusion list has to
 * be extended for every new app, package, and top-level folder, and nothing
 * fails when it isn't — the guard just quietly stops covering the new thing.
 * An exclusion list does not: anything added to this repo is scanned until
 * someone argues it out, and the argument has to be written here.
 *
 * Only two things are out, and both are the same reason: we did not author
 * it, or it is the code that implements the rejection.
 *
 * Pure and filesystem-free so the surface is testable directly.
 */
export function isScannedPath(relPath) {
  const norm = relPath.split("\\").join("/");
  if (norm === "" || norm.startsWith("..")) return false;
  if (norm.split("/").some((segment) => SKIP_DIRS.has(segment))) return false;
  if (REJECTION_IMPL_FILES.has(norm)) return false;
  return SCAN_EXTENSIONS.test(norm);
}

/**
 * A quoted `preset/<name>` model string. Backticked prose and bare text inside
 * a fence are how the migration guidance names it, and both are correct.
 */
const QUOTED_PRESET = /["']preset\/[a-zA-Z0-9_-]+["']/;

/**
 * A quoted direct `anthropic/claude-…` or pinned `anthropic:claude-…` id with
 * a dotted version (`4.5`). The quote must sit directly before `anthropic`,
 * which is what keeps gateway strings (`"vercel:anthropic/claude-haiku-4.5"`)
 * out.
 */
const QUOTED_DOTTED_ANTHROPIC = /["']anthropic[/:]claude-[a-z0-9-]*\d\.\d[a-z0-9.-]*["']/;

/**
 * A quoted `gateway/provider/model` string: a known gateway or provider name,
 * then two or more slash segments. Group 1 is the string without its quotes.
 */
const QUOTED_SLASH_MULTI_HOP =
  /["'`]((?:vercel|openrouter|openai|anthropic|google|typesafe-ai)\/[A-Za-z0-9._:-]+\/[A-Za-z0-9._:/-]+)["'`]/g;

/** The removed resolver option, recognised only near a resolver construction. */
const RESOLVER_CALL = /createModelResolver\s*\(/;
const PRESETS_OPTION = /(^|[\s{,])presets\s*:/;

/**
 * How far after `createModelResolver(` a `presets:` key still reads as that
 * call's option. Long enough for the `keys` / `defaultModel` lines that
 * usually precede it, short enough not to swallow the next example.
 */
const RESOLVER_WINDOW = 15;

/**
 * Every scannable file in the repo, walking from the root.
 *
 * The walk carries no surface knowledge of its own — it prunes and selects
 * through `isScannedPath`, so what CI scans and what the test pins cannot
 * drift apart. Symlinks are neither followed nor collected (`isDirectory`
 * and `isFile` are both false for them), which keeps `.claude/skills` from
 * pulling `.agents` in a second time under another path.
 */
function collectFiles() {
  const files = [];

  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      const rel = relative(ROOT, abs);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(abs);
      } else if (entry.isFile() && isScannedPath(rel)) {
        files.push(abs);
      }
    }
  };

  walk(ROOT);
  return files;
}

/**
 * Scan in-memory sources, returning `{ file, line, text, rule }` per violation,
 * plus `suggestion` (the colon spelling) for a slash multi-hop string.
 *
 * Pure and filesystem-free so the rules — especially the stateful
 * `RESOLVER_WINDOW`, which no regex export can pin — are testable from fixture
 * text rather than by waiting for a red CI run on someone's PR.
 */
export function scanSources(sources) {
  const hits = [];

  for (const { path, text: body } of sources) {
    let resolverWindow = 0;
    const history = isRetainedHistory(path);

    body.split("\n").forEach((text, index) => {
      if (QUOTED_PRESET.test(text)) {
        hits.push({ file: path, line: index + 1, text: text.trim(), rule: "preset-string" });
      }

      if (QUOTED_DOTTED_ANTHROPIC.test(text)) {
        hits.push({ file: path, line: index + 1, text: text.trim(), rule: "dotted-anthropic-id" });
      }

      if (!history) {
        for (const match of text.matchAll(QUOTED_SLASH_MULTI_HOP)) {
          hits.push({
            file: path,
            line: index + 1,
            text: text.trim(),
            rule: "slash-multi-hop",
            suggestion: match[1].replace("/", ":"),
          });
        }
      }

      if (RESOLVER_CALL.test(text)) resolverWindow = RESOLVER_WINDOW;

      if (resolverWindow > 0 && PRESETS_OPTION.test(text)) {
        hits.push({ file: path, line: index + 1, text: text.trim(), rule: "presets-option" });
      }

      if (resolverWindow > 0) resolverWindow -= 1;
    });
  }

  return hits;
}

/** Read one file off disk and scan it. */
function scanFile(abs) {
  return scanSources([{ path: relative(ROOT, abs), text: readFileSync(abs, "utf8") }]);
}

/** Per-rule report copy: what was found, and what to do about it. */
const RULES = [
  {
    rule: "preset-string",
    heading: (n) => `${n} quoted preset/* model string(s)`,
    fix:
      `  preset/* strings fail at runtime. Use a direct "provider/model"` +
      `\n  string, or "intent/<name>" on a resolver that declares that intent` +
      `\n  (an intent/* string with no matching intent and no defaultModel` +
      `\n  throws too). Naming preset/* as a rejected value stays fine —` +
      `\n  write it in backticks rather than quotes.`,
  },
  {
    rule: "presets-option",
    heading: (n) => `${n} use(s) of the removed 'presets' resolver option`,
    fix:
      `  createModelResolver no longer reads 'presets'. Declare 'intents'` +
      `\n  plus the required 'defaultModel' instead.`,
  },
  {
    rule: "dotted-anthropic-id",
    heading: (n) => `${n} direct Anthropic model id(s) spelled with a dot`,
    fix:
      `  A direct "anthropic/…" id reaches Anthropic as written, and Anthropic` +
      `\n  spells its ids with hyphens: "anthropic/claude-haiku-4-5", not` +
      `\n  "anthropic/claude-haiku-4.5". The dotted spelling belongs behind a` +
      `\n  gateway prefix: "vercel:anthropic/claude-haiku-4.5".`,
  },
  {
    rule: "slash-multi-hop",
    heading: (n) => `${n} model string(s) in the removed gateway/provider/model form`,
    fix:
      `  The slash multi-hop form was removed and throws. Name the route with a` +
      `\n  colon, the way AI SDK's provider registry does: "vercel:openai/gpt-5.4",` +
      `\n  not "vercel/openai/gpt-5.4". Each site above shows its new spelling.`,
  },
];

function main() {
  const hits = collectFiles().flatMap(scanFile);

  if (hits.length === 0) {
    console.log("✓ No removed model-string syntax.");
    return;
  }

  for (const { rule, heading, fix } of RULES) {
    const matched = hits.filter((h) => h.rule === rule);
    if (matched.length === 0) continue;

    console.error(`\n✗ ${heading(matched.length)}:\n`);
    for (const hit of matched) {
      const fix = hit.suggestion === undefined ? "" : `   (write "${hit.suggestion}")`;
      console.error(`    ${hit.file}:${hit.line}  →  ${hit.text}${fix}`);
    }
    console.error(`\n${fix}\n`);
  }

  process.exit(1);
}

export const resolverWindow = RESOLVER_WINDOW;

/**
 * The exclusion, exported so its test drives cases from the real set instead
 * of holding a second copy of the list.
 */
export const rejectionImplFiles = [...REJECTION_IMPL_FILES];

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
