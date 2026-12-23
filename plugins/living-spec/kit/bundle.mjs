// ../../plugins/living-spec/kit/index.ts
import { dirname as dirname2, join as join2 } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/living-spec/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";

// ../../plugins/living-spec/ui/rules.ts
var MOST = { lines: 30, checks: 8, leans: 6, removed: 5 };
var LONGEST = { title: 80, line: 240, note: 200, path: 200, quote: 300 };
var TAKEN_BACK = 6e4;
var NO_SPEC = { title: "", lines: [], removed: [], version: 0 };
var Refused = class extends Error {
};
var freshId = (prefix) => prefix + Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) => byte.toString(16).padStart(2, "0")).join("");
var oneLine = (text) => text.trim().replace(/\s+/g, " ");
var words = (text, most, what) => {
  const said = oneLine(text);
  if (said === "") throw new Refused(`${what} needs a few words.`);
  if (said.length > most) throw new Refused(`${what} is too long. Keep it under ${most} characters.`);
  return said;
};
var lineWords = (text) => {
  const said = oneLine(text.replace(new RegExp("(?![\\u200c\\u200d])\\p{Cf}", "gu"), ""));
  if (said.length > LONGEST.line) throw new Refused(`\u201C${said.slice(0, 40)}\u2026\u201D is too long, with ${said.length} characters. Keep a line under ${LONGEST.line}.`);
  return words(said, LONGEST.line, "A line");
};
var plain = (text) => oneLine(text).toLowerCase().replace(/[.\s]+$/, "");
var same = (a, b) => b !== void 0 && plain(a) === plain(b);
var ON = "(?:(?![\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}])[\\p{L}\\p{N}_])";
var [STARTS, ENDS] = [new RegExp(`^${ON}`, "u"), new RegExp(`${ON}$`, "u")];
var GOES_ON = new RegExp(`^(?:${ON}|[.]\\d|,\\d{3}(?!\\d))`, "u");
var BEGAN = new RegExp(`(?:${ON}|\\d[.])$`, "u");
var says = (flat2, quote) => times(flat2, quote) > 0;
function times(flat2, quote) {
  let count = 0;
  const [first, last, thousands] = [STARTS.test(quote), ENDS.test(quote), /^\d{3}(?!\d)/.test(quote)];
  for (let at = flat2.indexOf(quote); at !== -1; at = flat2.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    const goesOn = last && GOES_ON.test(flat2.slice(end, end + 5));
    const before = flat2.slice(Math.max(0, at - 2), at);
    const minus = /^\d/.test(quote) && /(?:^|[^\p{L}\p{N}_)\]])-$/u.test(before);
    const began = first && (minus || BEGAN.test(before) || thousands && /\d,$/.test(before));
    if (!goesOn && !began) count += 1;
  }
  return count;
}
var isHeading = (text) => text.startsWith("#");
var headingText = (text) => text.replace(/^#+\s*/, "");
var lineOf = (spec, id2) => {
  const line2 = spec.lines.find((one) => one.id === id2);
  if (line2 === void 0) throw new Refused("That line isn't in the spec any more.");
  return line2;
};
var newLine = (id2, text) => ({ id: id2, text: lineWords(text), leans: [], checks: [], job: null });
function numbers(spec) {
  return new Map(spec.lines.filter((line2) => !isHeading(line2.text)).map((line2, at) => [line2.id, at + 1]));
}
function stampOf(spec, line2) {
  const text = [line2.text, ...line2.leans.map((id2) => spec.lines.find((one) => one.id === id2)?.text ?? "")].map(plain).join("\n");
  let hash = 5381;
  for (let at = 0; at < text.length; at += 1) hash = (hash * 33 ^ text.charCodeAt(at)) >>> 0;
  return hash.toString(36);
}
function changed(spec, edit2, maker) {
  if (edit2.do === "start") {
    if (spec.title !== "") throw new Refused(`There is already a spec, \u201C${spec.title}\u201D. Clear it first.`);
    if (edit2.lines.length === 0) throw new Refused("A spec needs at least one line.");
    if (edit2.lines.length > MOST.lines) throw new Refused(`That is ${edit2.lines.length} lines. A spec holds ${MOST.lines}.`);
    return { title: words(edit2.title, LONGEST.title, "The title"), lines: edit2.lines.map((line2) => newLine(line2.id, line2.text)), removed: [] };
  }
  if (edit2.do === "clear") return NO_SPEC;
  if (spec.title === "") throw new Refused("There is no spec yet.");
  const swap = (line2, next) => ({ ...spec, lines: spec.lines.map((one) => one === line2 ? { ...line2, ...next } : one) });
  const place = (line2, after) => {
    if (spec.lines.length >= MOST.lines) throw new Refused(`A spec holds ${MOST.lines} lines. Remove one first.`);
    const at = after === "" ? 0 : after === void 0 ? spec.lines.length : spec.lines.findIndex((one) => one.id === after) + 1 || spec.lines.length;
    return [...spec.lines.slice(0, at), line2, ...spec.lines.slice(at)];
  };
  switch (edit2.do) {
    case "retitle": {
      const title = words(edit2.title, LONGEST.title, "The title");
      if (spec.title !== edit2.from && spec.title !== title) throw new Refused(`The title changed meanwhile. It now says \u201C${spec.title}\u201D`);
      return { ...spec, title };
    }
    case "add":
      return spec.lines.some((line2) => line2.id === edit2.id) ? spec : { ...spec, lines: place(newLine(edit2.id, edit2.text), edit2.after) };
    case "reword": {
      const line2 = lineOf(spec, edit2.id);
      const text = lineWords(edit2.text);
      if (line2.text !== edit2.from && line2.text !== text) throw new Refused(`That line changed meanwhile. It now says \u201C${line2.text}\u201D`);
      return swap(line2, { text });
    }
    case "remove": {
      const line2 = lineOf(spec, edit2.id);
      const at = spec.lines.indexOf(line2);
      return { ...spec, lines: spec.lines.filter((one) => one !== line2), removed: [{ line: line2, after: spec.lines[at - 1]?.id ?? "" }, ...spec.removed].slice(0, MOST.removed) };
    }
    case "restore": {
      const back = spec.removed.find((one) => one.line.id === edit2.id);
      if (back === void 0) throw new Refused("That line can't be brought back any more.");
      return { ...spec, lines: place(back.line, back.after), removed: spec.removed.filter((one) => one !== back) };
    }
    case "lean": {
      const line2 = lineOf(spec, edit2.id);
      const on = lineOf(spec, edit2.on);
      if (on === line2 || isHeading(on.text) || isHeading(line2.text)) throw new Refused("A line can only lean on another line.");
      if (!edit2.is) {
        const without = (check) => fits(spec, line2, check) ? { ...check, leaned: Object.fromEntries(Object.entries(check.leaned).filter(([id2]) => id2 !== on.id)) } : check;
        return swap(line2, { leans: line2.leans.filter((id2) => id2 !== on.id), checks: line2.checks.map(without) });
      }
      if (line2.leans.includes(on.id)) return spec;
      if (line2.leans.length >= MOST.leans) throw new Refused(`A line can lean on ${MOST.leans} others.`);
      return swap(line2, { leans: [...line2.leans, on.id], checks: line2.checks.map((check) => ({ ...check, leaned: { [on.id]: on.text, ...check.leaned } })) });
    }
    case "check": {
      const line2 = lineOf(spec, edit2.id);
      if (isHeading(line2.text)) throw new Refused("A heading has nothing to prove.");
      if (edit2.stamp !== stampOf(spec, line2)) throw new Refused(`Line ${numbers(spec).get(line2.id)} changed since it was read. Read it again.`);
      const path = edit2.path.trim() === "" ? "" : words(edit2.path, LONGEST.path, "The file's path");
      const quote = path === "" ? "" : words(edit2.quote, LONGEST.quote, "The text in the file");
      const canLean = (id2) => id2 !== line2.id && spec.lines.some((one) => one.id === id2 && !isHeading(one.text));
      if (edit2.leans?.every(canLean) === false) throw new Refused("A line can only lean on another line of the spec.");
      const leans = [.../* @__PURE__ */ new Set([...line2.leans.filter(canLean), ...edit2.leans ?? []])];
      if (leans.length > MOST.leans) throw new Refused(`A line can lean on ${MOST.leans} others.`);
      const fitting = line2.checks.filter((one) => one.says !== "unsure" && fits(spec, line2, one));
      const [last, proof] = [fitting[0], fitting.find((one) => one.says === "yes")];
      const check = {
        id: freshId("k"),
        says: edit2.says,
        by: maker.by,
        at: maker.at,
        note: edit2.note.trim() === "" && path !== "" ? "" : words(edit2.note, LONGEST.note, "What shows it"),
        path,
        quote,
        words: line2.text,
        leaned: Object.fromEntries(leans.map((id2) => [id2, lineOf(spec, id2).text])),
        whileGone: edit2.says === "no" && maker.seen.checks[proof?.id ?? ""]?.holds === false && (last === proof || last?.whileGone === true)
      };
      const mistaken = edit2.says === "no" && proof !== void 0 && last === proof && proof.by === maker.by && maker.at - proof.at < TAKEN_BACK && maker.seen.checks[proof.id]?.holds !== false;
      const kept = line2.checks.filter((one) => !(mistaken && one === proof) && !(one.says === check.says && same(one.words, check.words) && sameLeaned(one.leaned, check.leaned)));
      return swap(line2, { leans, checks: [check, ...kept].slice(0, MOST.checks) });
    }
    case "job": {
      const line2 = lineOf(spec, edit2.id);
      return swap(line2, { job: { task: edit2.task, part: edit2.part, words: lineWords(edit2.words), at: maker.at, asked: false } });
    }
    case "asked": {
      const its = (line2) => line2.job?.task === edit2.task && !line2.job.asked;
      if (!spec.lines.some(its)) throw new Refused("Another window has already asked for that check.");
      return { ...spec, lines: spec.lines.map((line2) => its(line2) ? { ...line2, job: { ...line2.job, asked: true } } : line2) };
    }
  }
}
var sameLeaned = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id2, text]) => same(text, b[id2]));
function apply(spec, edits, maker) {
  let next = spec;
  for (const edit2 of edits) next = { ...changed(next, edit2, maker), version: spec.version + 1 };
  return next;
}
var under = (line2, check) => [.../* @__PURE__ */ new Set([...line2.leans, ...Object.keys(check.leaned)])];
function fits(spec, line2, check) {
  return same(check.words, line2.text) && under(line2, check).every((id2) => same(check.leaned[id2] ?? "", spec.lines.find((one) => one.id === id2)?.text));
}
var holds = (seen, check) => check.path === "" || seen.checks[check.id]?.holds !== false;
function alone(spec, seen, line2) {
  const fitting = line2.checks.filter((check) => fits(spec, line2, check));
  const proofs = fitting.filter((check) => check.says === "yes");
  const said = fitting.find((check) => check.says !== "unsure");
  const newest = said?.whileGone === true && (said.path === "" || !holds(seen, said)) && proofs[0] !== void 0 && holds(seen, proofs[0]) ? proofs[0] : said;
  if (newest === void 0) {
    if (fitting[0] !== void 0) return { state: "open", why: "unsure", check: fitting[0], blame: null };
    const lost = line2.checks.find((check) => check.says === "yes");
    if (lost === void 0) return { state: "open", why: "unchecked", check: null, blame: null };
    if (!same(lost.words, line2.text)) return { state: "open", why: "reworded", check: lost, blame: null };
    const blame = under(line2, lost).find((id2) => !same(lost.leaned[id2] ?? "", spec.lines.find((one) => one.id === id2)?.text));
    return { state: "open", why: "leaned", check: lost, blame: spec.lines.some((one) => one.id === blame) ? blame : null };
  }
  if (newest.path !== "" && (seen.unreadable !== void 0 || seen.checks[newest.id]?.unread === true)) return { state: "open", why: "unreadable", check: newest, blame: null };
  if (newest.says === "yes") {
    if (newest.path === "") return { state: "yours", why: "word", check: newest, blame: null };
    return holds(seen, newest) ? { state: "proven", why: "file", check: newest, blame: null } : { state: "broken", why: "gone", check: newest, blame: null };
  }
  if (!holds(seen, newest)) return { state: "open", why: "doubtful", check: newest, blame: null };
  return proofs.length > 0 ? { state: "broken", why: "contradicted", check: newest, blame: null } : { state: "untrue", why: "denied", check: newest, blame: null };
}
var stands = (verdict) => verdict?.state === "proven" || verdict?.state === "yours";
function judge(spec, seen) {
  const verdicts = new Map(spec.lines.filter((line2) => !isHeading(line2.text)).map((line2) => [line2.id, alone(spec, seen, line2)]));
  for (let again = true; again; ) {
    again = false;
    for (const line2 of spec.lines) {
      const now = verdicts.get(line2.id);
      const blame = stands(now) ? line2.leans.find((id2) => verdicts.has(id2) && !stands(verdicts.get(id2))) : void 0;
      if (blame === void 0) continue;
      verdicts.set(line2.id, { state: "open", why: "rests", check: now.check, blame });
      again = true;
    }
  }
  return verdicts;
}
function tally(verdicts) {
  const count = (state) => [...verdicts.values()].filter((one) => one.state === state).length;
  return { all: verdicts.size, proven: count("proven"), yours: count("yours"), broken: count("broken"), untrue: count("untrue"), open: count("open") };
}
function jobOf(line2, tasks) {
  if (line2.job === null || !same(line2.job.words, line2.text)) return null;
  const status = tasks[line2.job.task]?.status;
  if (status === void 0 || status === "cancelled") return null;
  return { part: line2.job.part, task: line2.job.task, status: status === "done" || status === "failed" || status === "waiting" ? status : "going" };
}

// ../../plugins/living-spec/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import { z } from "zod";

// ../../plugins/living-spec/kit/files.ts
import { execFile } from "node:child_process";
import { constants, existsSync } from "node:fs";
import { open, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

// ../../plugins/living-spec/kit/comments.ts
var SCRIPT = /\.(?:[cm]?[jt]sx?|vue|svelte)$/i;
var C_LIKE = /\.(?:[cm]?[jt]sx?|vue|svelte|jsonc|java|kts?|go|rs|c|cc|cpp|h|hpp|cs|swift|php|scala|dart|proto|groovy|scss|less|tf|sol)$/i;
var HASHED = /\.(?:py|rb|sh|bash|zsh|ya?ml|toml|tf|pl|r|exs?|php|conf|cfg|ini|properties|graphql|ps1)$|(?:^|\/)(?:Dockerfile|Makefile)[^/]*$/i;
var DASHED = /\.(?:sql|lua|hs)$/i;
var MARKED = /\.(?:html?|xml|svg|vue|svelte|md|mdx)$/i;
function withoutComments(path, text) {
  const slashes = C_LIKE.test(path);
  const stars = slashes || /\.(?:css|sql)$/i.test(path);
  const hashes = HASHED.test(path);
  const dashes = DASHED.test(path);
  const marks = MARKED.test(path);
  if (!stars && !hashes && !dashes && !marks) return text;
  const script = SCRIPT.test(path);
  const [python, lua, php, jsx, styles] = ["py", "lua", "php", "[jt]sx", "(?:sc|le)ss"].map((end) => new RegExp(`\\.${end}$`, "i").test(path));
  const quoted = !marks || script;
  let out = "";
  let at = 0;
  let kept = 0;
  const holes = [];
  const drop = (end) => {
    out += `${text.slice(kept, at)} `;
    at = kept = end === -1 ? text.length : end;
  };
  const after = (mark, from) => {
    const found = text.indexOf(mark, from);
    return found === -1 ? -1 : found + mark.length;
  };
  const lineEnd = () => text.indexOf("\n", at);
  const template = () => {
    for (; at < text.length; at += 1) {
      if (text[at] === "\\") at += 1;
      else if (text[at] === "`") return void (at += 1);
      else if (text[at] === "$" && text[at + 1] === "{") {
        holes.push(0);
        return void (at += 2);
      }
    }
  };
  while (at < text.length) {
    const char = text[at];
    const [before, next] = [text[at - 1] ?? "\n", text[at + 1]];
    if (char === "\\") at += 2;
    else if (stars && char === "/" && next === "*" && !(jsx && /\w/.test(before))) drop(after("*/", at + 2));
    else if (slashes && char === "/" && next === "/" && before !== ":" && !(styles && before === "(") && !text.startsWith("//go:", at)) drop(lineEnd());
    else if (hashes && char === "#" && /\s/.test(before) && !(php && next === "[")) drop(lineEnd());
    else if (dashes && char === "-" && next === "-") drop(lua && text.startsWith("[[", at + 2) ? after("]]", at) : lineEnd());
    else if (marks && text.startsWith("<!--", at)) drop(after("-->", at + 4));
    else if (python && (text.startsWith('"""', at) || text.startsWith("'''", at))) {
      const end = after(text.slice(at, at + 3), at + 3);
      if (/(?:^|\n)[ \t]*$/.test(text.slice(Math.max(0, at - 80), at))) drop(end);
      else at = end === -1 ? text.length : end;
    } else if (script && char === "`") {
      at += 1;
      template();
    } else if (holes.length > 0 && (char === "{" || char === "}")) {
      at += 1;
      if (char === "{") holes[holes.length - 1] += 1;
      else if (holes.at(-1) > 0) holes[holes.length - 1] -= 1;
      else {
        holes.pop();
        template();
      }
    } else if (quoted && (char === '"' || char === "'" || char === "`")) at = pastText(text, at, char);
    else if (script && char === "/" && /(?:^|=>|[(,=:[!&|?{};\n]|\breturn)\s*$/.test(text.slice(Math.max(0, at - 12), at))) at = pastPattern(text, at);
    else at += 1;
  }
  return out + text.slice(kept);
}
function pastText(text, from, quote) {
  for (let at = from + 1; at < text.length; at += 1) {
    if (text[at] === "\\") at += 1;
    else if (text[at] === quote) return at + 1;
    else if (text[at] === "\n" && quote !== "`") return at;
  }
  return from + 1;
}
function pastPattern(text, from) {
  let listed = false;
  for (let at = from + 1; at < text.length && text[at] !== "\n"; at += 1) {
    if (text[at] === "\\") at += 1;
    else if (text[at] === "[") listed = true;
    else if (text[at] === "]") listed = false;
    else if (text[at] === "/" && !listed) return at + 1;
  }
  return from + 1;
}

// ../../plugins/living-spec/kit/files.ts
var MOST_BYTES = 1e6;
var APART = /^(?:\.git|\.flow-state|node_modules)$/;
var BUILT = /^(?:dist|build|coverage|\.next|\.turbo|\.venv|__pycache__)$/;
var SECRET = /^\.env(?!.*\.(?:example|sample|template)$)|\.(?:env|pem|key|p12|pfx|keystore|jks)$|^id_(?:rsa|dsa|ecdsa|ed25519)|^\.(?:npmrc|yarnrc(?:\.yml)?|netrc|pypirc|htpasswd|pgpass|git-credentials|vault-token|dockercfg|ssh|aws|azure|gnupg|docker|kube)$|^kubeconfig|^auth\.json$|^service[-_]?account.*\.json$|^(?:credentials|secrets?)$|^(?:.*[-_.])?(?:credentials|secrets?)\.(?:json|ya?ml|toml|ini|txt)$|^client_secret|(?:gcp|service|account|private|api|admin)[-_]?key\.json$|\.(?:tfvars|tfstate)(?:\.|$)|^\.?my\.cnf$/i;
var Missing = class extends Refused {
};
function projectFolder(ctx) {
  const data = ctx.dataRoot ?? process.cwd();
  const at = `${data}${sep}`.lastIndexOf(`${sep}.flow-state${sep}`);
  const opened = resolve(at === -1 ? data : data.slice(0, at) || sep);
  for (let folder = opened; ; folder = dirname(folder)) {
    if (existsSync(join(folder, ".git"))) return folder === homedir() ? opened : folder;
    if (dirname(folder) === folder) return opened;
  }
}
async function placeOf(root, path) {
  const parts = path.replace(/^\.\//, "").split(/[\\/]/);
  if (path.startsWith("/") || parts.some((part2) => part2 === ".." || /^[a-z]:$/i.test(part2))) throw new Refused("Give the file's path from the project's top folder.");
  if (parts.some((part2) => APART.test(part2))) throw new Refused(`${path} can't be used: it isn't one of the project's own files.`);
  if (parts.some((part2) => SECRET.test(part2))) throw new Refused(`${path} can't be used: by its name, it may hold a secret.`);
  const [inside, real] = await Promise.all([realpath(root), realpath(join(root, ...parts)).catch((error) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") throw new Missing(`There is no ${path} in the project.`);
    throw new Refused(`${path} can't be read.`);
  })]);
  if (!real.startsWith(inside.endsWith(sep) ? inside : `${inside}${sep}`)) throw new Refused(`${path} leads out of the project.`);
  if (real.slice(inside.length).split(sep).some((part2) => APART.test(part2) || SECRET.test(part2))) throw new Refused(`${path} can't be used: it leads to a file that isn't the project's own, or may hold a secret.`);
  return real;
}
function git(root, ...args) {
  const { GIT_DIR: _dir, GIT_WORK_TREE: _tree, GIT_INDEX_FILE: _index, ...env } = process.env;
  return new Promise((done) => {
    execFile(
      "git",
      ["-C", root, "--work-tree=.", "-c", "core.fsmonitor=false", "--literal-pathspecs", ...args],
      { env: { ...env, GIT_OPTIONAL_LOCKS: "0" }, maxBuffer: 64e6, timeout: 8e3 },
      (error, out) => done(error === null ? out : error.code === 1 && out === "" ? "" : void 0)
    );
  });
}
var shallowFirst = (paths) => {
  const depth = new Map(paths.map((path) => [path, path.split("/").length]));
  return paths.sort((a, b) => depth.get(a) - depth.get(b) || (a < b ? -1 : 1));
};
var pathsIn = (out) => shallowFirst([...new Set(out.split("\0"))].filter((path) => path !== "" && !path.endsWith("/") && !path.split("/").some((part2) => APART.test(part2) || SECRET.test(part2))));
async function tracked(root, folder) {
  if (!existsSync(join(root, ".git"))) return void 0;
  const out = await git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", folder === "" ? "." : folder);
  if (out === void 0) throw new Refused("Git can't say which files belong to this project, so none are read. Run `git status` in the project's folder to see why.");
  return pathsIn(out);
}
async function ownPlace(root, path) {
  const place = await placeOf(root, path);
  const [names, inside] = await Promise.all([tracked(root, path.replace(/^\.\//, "")), realpath(root)]);
  const real = place.slice(inside.length).split(sep).filter(Boolean).join("/");
  if (names !== void 0 && names.length === 0 && (await tracked(root, real))?.length === 0) throw new Refused(`${path} can't be used: to git it isn't part of this project. It is ignored, or belongs to another repository inside this one.`);
  if (names === void 0 && real.split("/").some((part2) => BUILT.test(part2))) throw new Refused(`${path} can't be used: it is in a folder that usually holds built files.`);
  return place;
}
var squeezed = (text) => text.replace(/\s+/g, " ");
var read = /* @__PURE__ */ new Map();
async function textOf(place, path) {
  const file = await open(place, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Refused(`${path} isn't a file.`);
    const [real, now] = await Promise.all([realpath(place), stat(place)]);
    if (real !== place || now.ino !== info.ino || now.dev !== info.dev) throw new Refused(`${path} changed while it was read. Try again.`);
    if (info.size > MOST_BYTES) throw new Refused(`${path} is too large to read.`);
    const stamp = `${info.ino}:${info.mtimeMs}:${info.ctimeMs}:${info.size}`;
    let kept = read.get(place);
    if (kept?.stamp !== stamp) {
      const text = await file.readFile("utf8");
      if (text.includes("\0")) throw new Refused(`${path} isn't a text file.`);
      kept = { stamp, text, flat: squeezed(text), code: squeezed(withoutComments(place, text)) };
      read.delete(place);
      read.set(place, kept);
      if (read.size > 200) read.delete(read.keys().next().value);
    }
    return { text: kept.text, flat: kept.flat, code: kept.code, changed: info.mtimeMs };
  } finally {
    await file.close();
  }
}
async function mustSay(root, path, quote, proof) {
  const wanted = squeezed(quote).trim();
  if (wanted === "") throw new Refused("Give the text in the file that shows it.");
  const { flat: flat2, code } = await textOf(await ownPlace(root, path.trim()), path);
  if (!says(flat2, wanted)) throw new Refused(`${path} doesn't say that. Copy the text exactly as it is in the file, with whole words and numbers.`);
  if (!proof) return;
  const count = times(code, wanted);
  if (count === 0) throw new Refused(`In ${path} that text is a comment, or has one in it. A comment proves nothing. Give the code alone.`);
  if (count > 1) throw new Refused(`${path} says that ${count} times, so the one that counts could change unseen. Give more of the text around it, such as the line before.`);
}
async function look(root, spec) {
  const checks = spec.lines.flatMap((line2) => line2.checks).filter((check) => check.path !== "");
  if (checks.length === 0) return { checks: {} };
  try {
    await readdir(root);
  } catch {
    return { checks: {}, unreadable: root };
  }
  const one = async (check) => {
    try {
      const { flat: flat2, code, changed: changed2 } = await textOf(await placeOf(root, check.path), check.path);
      return says(check.says === "yes" ? code : flat2, squeezed(check.quote).trim()) ? { holds: true, changed: changed2 } : { holds: false, missing: "text", changed: changed2 };
    } catch (error) {
      return error instanceof Missing ? { holds: false, missing: "file" } : { holds: true, unread: true };
    }
  };
  return { checks: Object.fromEntries(await Promise.all(checks.map(async (check) => [check.id, await one(check)]))) };
}
async function walk(root, folder, most) {
  const paths = [];
  let folders = [folder];
  while (folders.length > 0) {
    const next = [];
    for (const folder2 of folders) {
      const found = await readdir(join(root, folder2), { withFileTypes: true }).catch(() => []);
      for (const entry of found.sort((a, b) => a.name < b.name ? -1 : 1)) {
        if (APART.test(entry.name) || BUILT.test(entry.name) || SECRET.test(entry.name)) continue;
        const path = folder2 === "" ? entry.name : `${folder2}/${entry.name}`;
        if (entry.isDirectory()) next.push(path);
        else if (entry.isFile()) {
          if (paths.length >= most) return { paths, more: true };
          paths.push(path);
        }
      }
    }
    folders = next;
  }
  return { paths, more: false };
}
async function folderIn(root, under3) {
  const folder = under3.trim().replace(/^\.?\/+|\/+$/g, "").replace(/^\.$/, "");
  if (folder !== "") await placeOf(root, folder);
  return folder;
}
async function listFiles(root, under3) {
  const folder = await folderIn(root, under3);
  const all = await tracked(root, folder);
  if (all !== void 0) {
    const gone = new Set((await git(root, "ls-files", "-z", "--deleted"))?.split("\0"));
    if (gone.size > 1) all.splice(0, all.length, ...all.filter((path) => !gone.has(path)));
  }
  const { paths, more } = all === void 0 ? await walk(root, folder, 400) : { paths: all.slice(0, 400), more: all.length > 400 };
  return paths.length === 0 ? "No files there." : `${paths.join("\n")}${more ? `
There are ${all === void 0 ? "more" : `${all.length - 400} more, deeper down`}. List one folder at a time.` : ""}`;
}
var MOST_LOOKED = 4e3;
async function candidates(root, wanted, folder) {
  if (await tracked(root, folder) === void 0) return { ...await walk(root, folder, MOST_LOOKED), inside: [] };
  const word = (wanted.match(/[\x21-\x7e]+/g) ?? []).sort((a, b) => b.length - a.length)[0];
  const out = word === void 0 ? void 0 : await git(root, "grep", "-l", "-z", "-F", "-i", "--no-textconv", "--untracked", "-e", word, "--", folder === "" ? "." : folder);
  const at = folder === "" ? "." : folder;
  const [staged, others] = await Promise.all([git(root, "ls-files", "-z", "--stage", "--", at), git(root, "ls-files", "-z", "--others", "--exclude-standard", "--", at)]);
  const inside = [...(staged ?? "").split("\0").flatMap((one) => one.startsWith("160000 ") ? [one.slice(one.indexOf("	") + 1)] : []), ...(others ?? "").split("\0").filter((path) => path.endsWith("/"))];
  return { paths: out === void 0 ? await tracked(root, folder) ?? [] : pathsIn(out), more: false, inside };
}
async function searchFiles(root, text, under3) {
  const wanted = squeezed(text).trim().toLowerCase();
  if (wanted === "") throw new Refused("Say what text to look for.");
  const { paths, more, inside } = await candidates(root, wanted, await folderIn(root, under3));
  const found = [];
  const unread = [];
  const partly = () => [
    ...more ? [`Only the first ${MOST_LOOKED} files were searched. Search one folder at a time before you say that something is missing.`] : [],
    ...inside.length === 0 ? [] : [`Not searched, as other repositories inside this one: ${inside.slice(0, 5).join(", ")}${inside.length > 5 ? ` and ${inside.length - 5} more` : ""}.`],
    ...unread.length === 0 ? [] : [`Not read, as too large or not text: ${unread.slice(0, 5).join(", ")}${unread.length > 5 ? ` and ${unread.length - 5} more` : ""}.`]
  ];
  for (const [at, path] of paths.entries()) {
    const file = await placeOf(root, path).then((place) => textOf(place, path)).catch((error) => {
      if (error instanceof Refused && !(error instanceof Missing)) unread.push(path);
      return void 0;
    });
    if (file === void 0 || !file.flat.toLowerCase().includes(wanted)) continue;
    const before = found.length;
    file.text.split("\n").forEach((line2, row) => {
      if (squeezed(line2).toLowerCase().includes(wanted) && found.length < 40) found.push(`${path}:${row + 1}: ${line2.trim().slice(0, 200)}`);
    });
    if (found.length === before) found.push(`${path}: says that over several lines.`);
    if (found.length >= 40) return [...found, `These are the first 40. ${paths.length - at - 1} more files may say it. Search one folder, or for longer text.`, ...partly()].join("\n");
  }
  return [...found.length === 0 ? ["Nothing says that."] : found, ...partly()].join("\n");
}
async function readLines(root, path, from) {
  const { text } = await textOf(await ownPlace(root, path), path);
  const all = text.split("\n");
  let size = 0;
  const shown = all.slice(from - 1, from + 249).map((line2) => line2.length > 2e3 ? `${line2.slice(0, 2e3)}\u2026 (line cut)` : line2).filter((line2) => (size += line2.length + 1) <= 14e3);
  const last = from - 1 + shown.length;
  return `${path}, lines ${from} to ${last} of ${all.length}:
${shown.join("\n")}`;
}

// ../../plugins/living-spec/kit/store.ts
var id = z.string().min(1).max(40);
var part = z.enum(["change", "check"]);
var says2 = z.enum(["yes", "no", "unsure"]);
var line = z.object({
  id,
  text: z.string(),
  leans: z.array(id),
  checks: z.array(z.object({ id, says: says2, by: z.string(), at: z.number(), note: z.string(), path: z.string(), quote: z.string(), words: z.string(), leaned: z.record(z.string()), whileGone: z.boolean() })),
  job: z.object({ task: z.string(), part, words: z.string(), at: z.number(), asked: z.boolean() }).nullable()
});
var specSchema = z.object({ title: z.string(), lines: z.array(line), removed: z.array(z.object({ line, after: z.string() })), version: z.number() });
var shownSchema = z.object({
  spec: specSchema,
  seen: z.object({
    checks: z.record(z.object({ holds: z.boolean(), missing: z.enum(["file", "text"]).optional(), changed: z.number().optional(), unread: z.boolean().optional() })),
    unreadable: z.string().optional()
  })
});
var editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("start"), title: z.string(), lines: z.array(z.object({ id, text: z.string() })).max(200) }),
  z.object({ do: z.literal("clear") }),
  z.object({ do: z.literal("retitle"), title: z.string(), from: z.string() }),
  z.object({ do: z.literal("add"), id, text: z.string(), after: z.string().max(40).optional() }),
  z.object({ do: z.literal("reword"), id, text: z.string(), from: z.string() }),
  z.object({ do: z.literal("remove"), id }),
  z.object({ do: z.literal("restore"), id }),
  z.object({ do: z.literal("lean"), id, on: id, is: z.boolean() }),
  z.object({ do: z.literal("check"), id, stamp: z.string(), says: says2, note: z.string(), path: z.string(), quote: z.string() }),
  z.object({ do: z.literal("job"), id, part, task: z.string().min(1).max(200), words: z.string() }),
  z.object({ do: z.literal("asked"), task: z.string().min(1).max(200) })
]);
var resources = {
  livingSpec: defineResource({ scope: "user", flowIsolation: false, stateSchema: specSchema, default: NO_SPEC })
};
var refOf = (ctx) => ctx.resources.livingSpec;
var readSpec = (ctx) => refOf(ctx).state;
async function readShown(ctx) {
  const spec = readSpec(ctx);
  return { spec, seen: await look(projectFolder(ctx), spec) };
}
async function editSpec(ctx, by, plan) {
  const root = projectFolder(ctx);
  let refused;
  try {
    await retryOnConflict(
      () => updateStateWith(refOf(ctx), (async (now) => {
        const edits = plan(now);
        const seen = await look(root, now);
        for (const edit2 of edits) if (edit2.do === "check" && edit2.path.trim() !== "") await mustSay(root, edit2.path, edit2.quote, edit2.says === "yes");
        return { state: apply(now, edits, { by, at: Date.now(), seen }), result: void 0 };
      }))
    );
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    refused = error.message;
  }
  const after = await readShown(ctx);
  return refused === void 0 ? after : { ...after, refused };
}

// ../../plugins/living-spec/kit/flow.ts
var editInput = z2.object({ edits: z2.array(editSchema).min(1).max(60) });
var edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The spec after the edit, so the window that made it needn't wait for its next read.
  outputSchema: shownSchema.extend({ refused: z2.string().optional() }),
  resources,
  execute: async (input, ctx) => await editSpec(ctx, "You", () => input.edits)
});
var show = defineView({
  scope: "user",
  description: "The living spec: its lines, their proofs, and whether the project's files still hold them.",
  block: handler({ name: "show", inputSchema: z2.object({}), outputSchema: shownSchema, resources, execute: async (_input, ctx) => await readShown(ctx) })
});
var broken = defineView({
  scope: "user",
  description: "How many lines of the living spec a later change broke.",
  block: handler({
    name: "broken",
    inputSchema: z2.object({}),
    outputSchema: z2.number(),
    resources,
    execute: async (_input, ctx) => {
      const { spec, seen } = await readShown(ctx);
      return tally(judge(spec, seen)).broken;
    }
  })
});
var createFlow = () => defineFlow({ kind: "living-spec", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show, broken } })({ id: "living-spec" });

// ../../plugins/living-spec/kit/main-screen.ts
var MAIN_SCREEN_SLOTS = {
  pages: "teammates.pages",
  sidebars: "teammates.sidebars",
  sectionItems: "teammates.sectionItems",
  sheets: "teammates.sheets"
};
function hasPages(input) {
  const { hasSlot } = input;
  return hasSlot?.(MAIN_SCREEN_SLOTS.pages) ?? false;
}
function mainScreen(input, screen) {
  const { slug, title, icon, waiting, page, sidebar, fallback } = screen;
  if (!hasPages(input)) {
    return {
      [MAIN_SCREEN_SLOTS.sectionItems]: { [`workers/${slug}`]: { opens: `${slug}/main`, entry: fallback.row } },
      [MAIN_SCREEN_SLOTS.sheets]: { [`${slug}/main`]: { title, entry: fallback.sheet } }
    };
  }
  const tab = { title, ...icon === void 0 ? {} : { icon }, ...waiting === void 0 ? {} : { waiting } };
  if (sidebar === void 0) return { [MAIN_SCREEN_SLOTS.pages]: { [slug]: { ...tab, entry: page } } };
  return {
    [MAIN_SCREEN_SLOTS.pages]: { [slug]: { title, ...icon === void 0 ? {} : { icon }, entry: page } },
    [MAIN_SCREEN_SLOTS.sidebars]: { [slug]: { ...tab, opens: slug, entry: sidebar } }
  };
}
function fills(...sets) {
  const all = {};
  for (const set of sets) {
    for (const [slot, given] of Object.entries(set)) {
      const had = all[slot];
      all[slot] = had === void 0 ? given : Array.isArray(had) && Array.isArray(given) ? [...had, ...given] : { ...had, ...given };
    }
  }
  return all;
}

// ../../plugins/living-spec/kit/mixin.ts
import { defineMixin, handler as handler2 } from "@flow-state-dev/core";
import { z as z3 } from "zod";

// ../../plugins/living-spec/ui/words.ts
var LABEL = { proven: "Proven", yours: "Your word", broken: "Broken", untrue: "Not true", open: "Not proven" };
function ago(at, now = Date.now()) {
  const minutes = Math.round((now - at) / 6e4);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  return days < 30 ? `${days} days ago` : new Date(at).toLocaleDateString(void 0, { day: "numeric", month: "short", year: "numeric" });
}
var ended = (text) => /[.!?…]$/.test(text) ? text : `${text}.`;
function reason(spec, line2, verdict, seen, tasks) {
  const job = jobOf(line2, tasks);
  const check = verdict.check;
  const blamed = verdict.blame === null ? void 0 : numbers(spec).get(verdict.blame);
  if (job?.status === "going" && verdict.state !== "proven" && verdict.state !== "yours") return [job.part === "change" ? "Coder is changing the project." : "Spec Checker checks it when Coder is done."];
  if (job?.status === "waiting" && verdict.state !== "proven" && verdict.state !== "yours") return [job.part === "change" ? "Coder\u2019s change is waiting for you in Chief of Staff\u2019s conversation." : "Spec Checker checks it when Coder\u2019s task is done. That is waiting for you in Chief of Staff\u2019s conversation."];
  const quote = check === null ? "" : check.quote.length > 48 ? `${check.quote.slice(0, 47)}\u2026` : check.quote;
  const undone = job?.status === "done" ? " Coder finished, but nothing in your folder proves it yet." : job?.status === "failed" ? " Coder\u2019s task failed." : "";
  switch (verdict.why) {
    case "file":
      return check.note === "" ? [{ code: check.path }, " says ", { code: quote }] : [`${ended(check.note)} `, { code: `${check.path.split("/").at(-1)}: ${quote}`, extra: true }];
    case "word":
      return [`You said so ${ago(check.at)}: ${check.note}`];
    case "gone":
      return seen.checks[check.id]?.missing === "file" ? [{ code: check.path }, " is gone.", undone] : [{ code: check.path }, " no longer says ", { code: quote }, quote.endsWith("\u2026") ? "" : ".", undone];
    case "contradicted":
      return [`${check.by} found it isn\u2019t true any more. ${check.note}`, undone];
    case "reworded":
      return check.path !== "" && seen.checks[check.id]?.holds !== false && seen.checks[check.id]?.unread !== true && undone === "" ? ["Its words changed. ", { code: check.path }, " still says ", { code: quote }] : ["Its words changed since it was proven.", undone];
    case "leaned":
      return [blamed === void 0 ? "A line it depended on was removed." : `Line ${blamed} changed, and this was proven with its old words.`, undone];
    case "rests":
      return [`It has its own proof, but depends on line ${blamed}, which isn\u2019t proven.`];
    case "denied":
      return [check.note, undone];
    case "unsure":
      return [`${check.by} couldn\u2019t tell. ${check.note}`];
    case "doubtful":
      return ["What spoke against it is gone. Nobody has checked since.", undone];
    case "unreadable":
      return seen.unreadable === void 0 ? [{ code: check.path }, " can\u2019t be read right now."] : ["The project\u2019s files can\u2019t be read right now."];
    case "unchecked":
      return [undone === "" ? "Not checked yet." : undone.trim()];
  }
}
var flat = (said) => said.map((part2) => typeof part2 === "string" ? part2 : part2.code).join("");

// ../../plugins/living-spec/kit/mixin.ts
var CHECKER = "Spec Checker";
var answer = z3.object({ said: z3.string() });
function specInWords(spec, seen) {
  if (spec.title === "") return "There is no spec yet.";
  const verdicts = judge(spec, seen);
  const number = numbers(spec);
  return [
    `Spec: ${spec.title}`,
    ...spec.lines.map((line2) => {
      if (isHeading(line2.text)) return `(heading) ${headingText(line2.text)}`;
      const verdict = verdicts.get(line2.id);
      const leans = line2.leans.map((id2) => number.get(id2)).filter(Boolean);
      const job = line2.job === null ? "" : ` Waits for task ${line2.job.task}.`;
      return `Line ${number.get(line2.id)}, code ${line2.id}.${stampOf(spec, line2)}: \u201C${line2.text}\u201D ${LABEL[verdict.state]}. ${flat(reason(spec, line2, verdict, seen, {}))}${leans.length === 0 ? "" : ` Leans on line ${leans.join(", ")}.`}${job}`;
    })
  ].join("\n");
}
function idIn(spec, code) {
  const [id2 = "", stamp = ""] = code.trim().split(".");
  const line2 = spec.lines.find((one) => one.id === id2);
  if (line2 === void 0) throw new Refused(`No line has the code ${code}. Read the spec again.`);
  if (stampOf(spec, line2) !== stamp) throw new Refused(`Line ${numbers(spec).get(id2)} changed since you read it. Read the spec again.`);
  return { id: id2, stamp };
}
var inWords = async (work) => {
  try {
    return { said: await work() };
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { said: `Not done. ${error.message}` };
  }
};
var readLivingSpec = handler2({
  name: "readLivingSpec",
  description: "Read the living spec: every line with its code, whether it is proven, and why. Read it before you check a line: the codes change when the words do.",
  inputSchema: z3.object({}),
  outputSchema: answer,
  resources,
  execute: async (_input, ctx) => {
    const { spec, seen } = await readShown(ctx);
    return { said: specInWords(spec, seen) };
  }
});
var startLivingSpec = handler2({
  name: "startLivingSpec",
  description: "Write the living spec's first draft. Only works while there is no spec.",
  inputSchema: z3.object({
    title: z3.string().describe(`What it is about, a few words, at most ${LONGEST.title} characters.`),
    lines: z3.array(z3.string()).describe("Each line one plain statement that is either true of the project or not, at most 120 characters.")
  }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => inWords(async () => {
    const lines = input.lines.map((text) => ({ id: freshId("l"), text }));
    const { spec, seen, refused } = await editSpec(ctx, CHECKER, () => [{ do: "start", title: input.title, lines }]);
    return refused === void 0 ? specInWords(spec, seen) : `Not done. ${refused}`;
  })
});
var lineCode = z3.string().describe("The line's whole code, as readLivingSpec gives it.");
var record = (says3) => (input, ctx) => inWords(async () => {
  if (says3 === "yes" && input.path.trim() === "") throw new Refused("A proof needs a file in the project and the text in it.");
  const { spec, seen, refused } = await editSpec(ctx, CHECKER, (now) => [
    { do: "check", ...idIn(now, input.line), says: says3, note: input.note.replace(/`/g, ""), path: input.path.replace(/^\.\//, ""), quote: input.text, leans: (input.leansOn ?? []).map((code) => idIn(now, code).id) }
  ]);
  if (refused !== void 0) return `Not done. ${refused}`;
  const line2 = spec.lines.find((one) => one.id === input.line.trim().split(".")[0]);
  if (line2 === void 0) return "Recorded, and the line was removed since.";
  const verdict = judge(spec, seen).get(line2.id);
  return `Recorded. Line ${numbers(spec).get(line2.id)} is now: ${LABEL[verdict.state]}. ${flat(reason(spec, line2, verdict, seen, {}))} Its code is ${line2.id}.${stampOf(spec, line2)}.`;
});
var proveSpecLine = handler2({
  name: "proveSpecLine",
  description: "Record proof that a line of the living spec is true: a file and the exact text in it that shows it. Refused when the file doesn't hold that text, holds it more than once, or only in a comment.",
  inputSchema: z3.object({
    line: lineCode,
    path: z3.string().describe("The file, from the project's top folder."),
    text: z3.string().describe("The text in the file that shows it, copied exactly. One statement, the shortest that would have to change if the line stopped being true, to its end, such as `MAX = 7;`. Code, not a comment. It must be in the file only once: if it is there more often, add the line before it. Usually under 120 characters."),
    note: z3.string().describe("Why that text shows the line is true, one short plain sentence for somebody who doesn't read code, at most 70 characters."),
    leansOn: z3.array(z3.string()).optional().describe("Codes of the other lines this proof took for granted: if their words changed, this one would have to be checked again. Usually none.")
  }),
  outputSchema: answer,
  resources,
  execute: record("yes")
});
var disproveSpecLine = handler2({
  name: "disproveSpecLine",
  description: "Record that a line of the living spec isn't true of the project today, and what shows it.",
  inputSchema: z3.object({
    line: lineCode,
    note: z3.string().describe("What is true instead, or what is missing, one plain sentence, at most 110 characters."),
    path: z3.string().describe("The file that shows it. Empty when nothing in the project does what the line says."),
    text: z3.string().describe("The text in that file, copied exactly, at most 120 characters. Empty when there is no file.")
  }),
  outputSchema: answer,
  resources,
  execute: record("no")
});
var leaveSpecLineOpen = handler2({
  name: "leaveSpecLineOpen",
  description: "Record that the project's files can't show whether a line of the living spec is true, and what the user could try to find out.",
  inputSchema: z3.object({ line: lineCode, note: z3.string().describe("What the files don't show, and what the user could try, one plain sentence, at most 140 characters.") }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => record("unsure")({ ...input, path: "", text: "" }, ctx)
});
var under2 = z3.string().describe("Only this folder. Empty for the whole project.");
var listSpecFiles = handler2({
  name: "listSpecFiles",
  description: "List the project's files as they are on disk now.",
  inputSchema: z3.object({ folder: under2 }),
  outputSchema: answer,
  execute: (input, ctx) => inWords(() => listFiles(projectFolder(ctx), input.folder))
});
var searchSpecFiles = handler2({
  name: "searchSpecFiles",
  description: "Find text in the project's files as they are on disk now. Plain text, not a pattern. Upper and lower case count as the same.",
  inputSchema: z3.object({ text: z3.string().describe("The text to find, a word or a few."), folder: under2 }),
  outputSchema: answer,
  execute: (input, ctx) => inWords(() => searchFiles(projectFolder(ctx), input.text, input.folder))
});
var readSpecFile = handler2({
  name: "readSpecFile",
  description: "Read up to 250 lines of one of the project's files as it is on disk now.",
  inputSchema: z3.object({ path: z3.string().describe("The file, from the project's top folder."), from: z3.number().int().min(1).describe("The first line to read, 1 for the start.") }),
  outputSchema: answer,
  execute: (input, ctx) => inWords(() => readLines(projectFolder(ctx), input.path, input.from))
});
var mixin = defineMixin({
  name: "livingSpec",
  resources,
  presets: {
    tools: { tools: [readLivingSpec, startLivingSpec, proveSpecLine, disproveSpecLine, leaveSpecLineOpen, listSpecFiles, searchSpecFiles, readSpecFile] },
    default: ["tools"]
  }
});

// ../../plugins/living-spec/kit/index.ts
var TEAMMATES = { kitName: "teammates", slots: MAIN_SCREEN_SLOTS };
var WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } };
var ui = (file) => join2(dirname2(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "living-spec",
  requires: [TEAMMATES, WORKFORCE],
  contributes: (input) => fills(
    { [WORKFORCE.slots.uses]: [mixin] },
    mainScreen(input, {
      slug: "living-spec",
      title: "Living Spec",
      icon: "circle-check",
      waiting: "living-spec/broken",
      page: ui("main-page.tsx"),
      fallback: { sheet: ui("spec-sheet.tsx"), row: ui("launch.tsx") }
    })
  ),
  install: () => ({ flows: [createFlow()] })
});
export {
  index_default as default
};
