// FIX-3161 (D4): what a staged draft's code can reach, read by the host, never by the model that wrote it.
/**
 * The plugin reach check: what a staged draft's code can reach outside the app, read from its
 * code without running any of it.
 *
 * Its sources are the confined build's import graph (esbuild's metafile: every module the bundle
 * holds must be the draft's own) and a parse of each of the draft's code files, after esbuild
 * strips its types, mapped back to the file's own lines. It lists:
 *
 * - **network**: Node's network modules, `fetch`, sockets, and every host the code names;
 * - **machine**: programs and workers started, files read, written or deleted (with the path when
 *   the code spells it), the process stopped or moved, native add-ons;
 * - **env**: each environment variable read, keys and tokens flagged;
 * - **libraries**: the host libraries it uses.
 *
 * Code the check can't read is **unreadable**, and the stage refuses it: `eval`, `new Function`
 * (bare or as a global's property), an import or `require` whose name is computed, a global
 * reached by a computed name, a capability used other than by calling it or reading its members
 * (an alias, a destructure, an argument: the check reads by spelling, so it can't follow one), a package
 * import, `String.fromCharCode`, very long encoded strings, and modules that load code from a
 * string (`vm`, `module`). It reads what the code says: a host library's own reach, a URL that
 * arrives at run time and a path built at run time are not in its list.
 */
import { readFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { extname, resolve } from "node:path";
import { parse, type Node } from "acorn";
import type { Metafile } from "esbuild";
import { isHostLibrary } from "../ui/contract";
import { inside } from "../real-path";
import type { PluginReach, ReachFinding } from "./contract";

/** The extensions the check parses: every file a bundle or a fill could run. */
const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

/** Node's modules that reach the network. */
const NETWORK_MODULES = new Set(["net", "http", "https", "http2", "dgram", "tls", "dns", "dns/promises"]);
/** Node's modules that act on the machine, and what importing one means. */
const MACHINE_MODULES: Readonly<Record<string, string>> = {
  child_process: "starts programs",
  worker_threads: "starts workers",
  cluster: "starts processes",
  fs: "uses files",
  "fs/promises": "uses files",
  sqlite: "uses database files",
  os: "reads facts about the machine",
};
/** Node's modules that reach nothing outside the process. Any other built-in is refused, so a new one isn't read as reaching nothing. */
const PLAIN_MODULES = new Set(["assert", "assert/strict", "buffer", "events", "path", "path/posix", "path/win32", "querystring", "string_decoder", "url", "util", "util/types", "stream", "stream/promises", "stream/web", "timers", "timers/promises", "zlib", "punycode"]);
/** Globals that run code from outside the checked tree (a worker's script) or from a string (a timer given one). */
const CODE_LOADERS = new Set(["Worker", "SharedWorker", "importScripts", "navigator.serviceWorker"]);
/** Timers that run a string as code when given one. */
const STRING_TIMERS = new Set(["setTimeout", "setInterval", "setImmediate"]);
/** Node's modules that run code the check can't read. */
const UNREADABLE_MODULES: Readonly<Record<string, string>> = {
  vm: "runs code from a string",
  module: "loads modules by a name the check can't follow",
  process: "reaches the process under names the check can't follow",
  inspector: "drives the process's debugger",
  v8: "reaches the engine's internals",
};
/** The globals a computed name may not reach through. */
const GLOBAL_OBJECTS = new Set(["globalThis", "global", "window", "self", "process", "require", "module", "exports", "navigator"]);
/** The names of the global object itself: `globalThis.fetch` is `fetch`. */
const GLOBAL_HOLDERS = new Set(["globalThis", "global", "window", "self"]);
/** Globals the check follows only by their members (`process.env.KEY`), so it refuses them used as a value. */
const CAPABILITY_OBJECTS = new Set(["process", "navigator"]);
/** The process's own members that act on the machine, and what each does. */
const PROCESS_MEMBERS: Readonly<Record<string, string>> = {
  exit: "stops the process",
  abort: "stops the process",
  kill: "stops a process",
  chdir: "moves the process's working folder",
  dlopen: "loads a native add-on",
  binding: "reaches Node's internals",
  setuid: "changes the process's user",
  setgid: "changes the process's group",
};
/** The process's members a draft may read without being refused: the environment, what's listed above, and plain facts about the runtime. */
const PROCESS_READABLE = new Set(["env", ...Object.keys(PROCESS_MEMBERS), "platform", "arch", "version", "versions", "nextTick", "hrtime", "uptime", "memoryUsage", "cwd", "emitWarning", "stdout", "stderr"]);
/** Constructors that open a connection. */
const NETWORK_CONSTRUCTORS = new Set(["WebSocket", "EventSource", "XMLHttpRequest"]);
/** Globals the check follows only where they are called, so it refuses them used as a value. */
const CAPABILITY_CALLS = new Set(["fetch", "require", "navigator.sendBeacon", ...NETWORK_CONSTRUCTORS, ...Object.keys(PROCESS_MEMBERS).map((member) => `process.${member}`)]);
/** An environment variable's name that reads as a credential. */
const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH/i;
/** A host the code names, in a string: `scheme://host`. */
const URL_HOST = /\b(?:https?|wss?):\/\/([a-z0-9.-]+(?::\d+)?)/gi;
/** The shortest run of base64 or hex characters read as an encoded payload. */
const ENCODED_MIN = 400;
const ENCODED = /^[A-Za-z0-9+/=_-]+$/;
/** The most `\x`/`\u` escapes a string's source may hold before it reads as an encoded payload. */
const ESCAPES_MAX = 40;

/** The reach check found code it can't read: each finding names the file, the line and why. */
export class UnreadablePluginCode extends Error {
  constructor(readonly findings: readonly ReachFinding[]) {
    super(
      `Workstation can't read what this plugin's code would do, so it isn't staged: ${findings
        .map((finding) => `${finding.file}:${finding.line} ${finding.what}`)
        .join("; ")}. Rewrite those lines so each name is spelled out.`,
    );
    this.name = "UnreadablePluginCode";
  }
}

/**
 * Read what the code in `tree` (a staged copy of a draft) can reach. `files` are the tree's files
 * as it lists them; `metafile`, when the kit was built, is the confined build's import graph.
 *
 * @throws UnreadablePluginCode for code the check can't read, or a bundled module from outside the tree.
 */
export async function checkPluginReach(tree: string, files: readonly string[], metafile: Metafile | undefined): Promise<PluginReach> {
  const reach: PluginReach = { network: [], machine: [], env: [], libraries: [] };
  const unreadable: ReachFinding[] = [];
  for (const input of Object.keys(metafile?.inputs ?? {})) {
    if (!inside(tree, resolve(tree, input))) unreadable.push({ what: `bundles "${input}", which is outside the plugin`, file: "kit/index.ts", line: 1 });
  }
  const { transform } = await import("esbuild");
  for (const file of files) {
    if (!CODE_EXTENSIONS.has(extname(file))) continue;
    const source = await readFile(resolve(tree, file), "utf8");
    let code: string;
    let lineOf: (generated: number, column: number) => number;
    try {
      const out = await transform(source, {
        loader: loaderOf(file),
        format: "esm",
        target: "es2022",
        jsx: "automatic",
        sourcemap: "external",
        sourcefile: file,
        tsconfigRaw: "{}",
      });
      code = out.code;
      lineOf = originalLines(out.map);
    } catch (error) {
      unreadable.push({ what: `doesn't parse: ${firstLine(error)}`, file, line: 1 });
      continue;
    }
    let ast: Node;
    try {
      ast = parse(code, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true, allowReturnOutsideFunction: true });
    } catch (error) {
      unreadable.push({ what: `doesn't parse: ${firstLine(error)}`, file, line: 1 });
      continue;
    }
    readFileCode(ast, file, lineOf, reach, unreadable);
  }
  if (unreadable.length > 0) throw new UnreadablePluginCode(unreadable);
  return reach;
}

/** esbuild's loader for a code file. */
function loaderOf(file: string): "ts" | "tsx" | "js" | "jsx" {
  const ext = extname(file);
  if (ext === ".tsx") return "tsx";
  if (ext === ".jsx") return "jsx";
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") return "js";
  return "ts";
}

function firstLine(error: unknown): string {
  return String((error as Error).message ?? error).split("\n")[0]!;
}

/** A module name without `node:`. */
function bare(name: string): string {
  return name.startsWith("node:") ? name.slice(5) : name;
}

type AnyNode = Node & Record<string, unknown>;

/** Walk one parsed file, adding to `reach` and `unreadable`. */
function readFileCode(ast: Node, file: string, lineOf: (generated: number, column: number) => number, reach: PluginReach, unreadable: ReachFinding[]): void {
  const at = (node: Node) => lineOf(node.loc?.start.line ?? 1, node.loc?.start.column ?? 0);
  const add = (list: ReachFinding[], what: string, node: Node) => {
    const line = at(node);
    if (!list.some((finding) => finding.what === what && finding.line === line && finding.file === file)) list.push({ what, file, line });
  };
  const refuse = (what: string, node: Node) => add(unreadable, what, node);
  /** Local names bound to a reaching module: `fs` (the whole module) or `readFile` (one export), by the module and the export. */
  const bound = new Map<string, { module: string; member?: string }>();

  /** A module the code loads, named literally. */
  const loads = (name: string, node: Node) => {
    const module = bare(name);
    if (isHostLibrary(name)) return add(reach.libraries, `uses ${name}`, node);
    if (!isBuiltin(name)) {
      if (name.startsWith(".") || name.startsWith("/")) return;
      return refuse(`imports the package "${name}", whose code Workstation can't read`, node);
    }
    if (UNREADABLE_MODULES[module] !== undefined) return refuse(`imports node:${module}, which ${UNREADABLE_MODULES[module]}`, node);
    if (NETWORK_MODULES.has(module)) return add(reach.network, `uses node:${module}`, node);
    if (MACHINE_MODULES[module] !== undefined) return add(reach.machine, `${MACHINE_MODULES[module]} (node:${module})`, node);
    if (!PLAIN_MODULES.has(module)) refuse(`imports node:${module}, which the check doesn't know`, node);
  };

  /** What a call through a bound module does. */
  const called = (module: string, member: string | undefined, args: readonly AnyNode[], node: Node) => {
    const first = args[0] === undefined ? undefined : staticString(args[0]);
    const named = member ?? "it";
    if (NETWORK_MODULES.has(module)) {
      const host = first === undefined ? undefined : hostOf(first);
      return add(reach.network, `node:${module}.${named}${host === undefined ? "" : ` to ${host}`}`, node);
    }
    if (module === "child_process") return add(reach.machine, `starts a program${first === undefined ? "" : `: ${first}`} (${named})`, node);
    if (module === "worker_threads" || module === "cluster") return add(reach.machine, `starts a worker (${named})`, node);
    if (module === "fs" || module === "fs/promises") {
      const verb = fileVerb(member ?? "");
      if (verb === undefined) return;
      return add(reach.machine, `${verb}${first === undefined ? "" : ` ${first}`}`, node);
    }
  };

  const visit = (node: AnyNode, parent: AnyNode | undefined): void => {
    switch (node.type) {
      case "ImportDeclaration": {
        const name = (node.source as AnyNode).value as string;
        loads(name, node);
        if (isBuiltin(name)) {
          for (const spec of node.specifiers as AnyNode[]) {
            const local = (spec.local as AnyNode).name as string;
            if (spec.type === "ImportSpecifier") bound.set(local, { module: bare(name), member: importedName(spec.imported as AnyNode) });
            else bound.set(local, { module: bare(name) });
          }
        }
        break;
      }
      case "ExportAllDeclaration":
      case "ExportNamedDeclaration":
        if (node.source !== null && node.source !== undefined) loads((node.source as AnyNode).value as string, node);
        break;
      case "ImportExpression": {
        const name = staticString(node.source as AnyNode);
        if (name === undefined) refuse("imports a module whose name is computed", node);
        else loads(name, node);
        break;
      }
      case "Property":
        if (parent?.type === "ObjectPattern" && (node.computed ? staticString(node.key as AnyNode) : ((node.key as AnyNode).name as string | undefined) ?? staticString(node.key as AnyNode)) === "constructor") {
          refuse("reaches .constructor, which can run code from a string", node);
        }
        break;
      case "Identifier":
        if (isReference(node, parent)) capability(node, parent);
        break;
      case "CallExpression":
      case "NewExpression": {
        const callee = node.callee as AnyNode;
        const args = node.arguments as AnyNode[];
        const global = globalPath(callee);
        if (global === "require") {
          const name = args[0] === undefined ? undefined : staticString(args[0]);
          if (name === undefined) refuse("requires a module whose name is computed", node);
          else {
            loads(name, node);
            if (isBuiltin(name) && parent?.type === "VariableDeclarator") bindRequire(parent.id as AnyNode, bare(name), bound);
          }
          break;
        }
        if (global !== undefined && STRING_TIMERS.has(global) && args[0] !== undefined && args[0].type !== "ArrowFunctionExpression" && args[0].type !== "FunctionExpression") {
          refuse(`passes ${global} something other than a function written in place, which it would run as code if it were a string`, node);
        }
        if (global === "document.createElement") {
          const tag = args[0] === undefined ? undefined : staticString(args[0])?.toLowerCase();
          if (tag === undefined || tag === "script" || tag === "iframe") refuse("creates a script or frame element, or one whose tag the check can't read", node);
        }
        if (global === "fetch") networkCall("fetch", args, node);
        else if (global !== undefined && NETWORK_CONSTRUCTORS.has(global)) networkCall(`opens a ${global}`, args, node);
        else if (global === "navigator.sendBeacon") networkCall("navigator.sendBeacon", args, node);
        else if (global === "String.fromCharCode") refuse("builds a string from character codes", node);
        else if (global?.startsWith("process.") && PROCESS_MEMBERS[global.slice(8)] !== undefined) add(reach.machine, PROCESS_MEMBERS[global.slice(8)]!, node);
        if (callee.type === "Identifier" && bound.has(callee.name as string)) {
          const binding = bound.get(callee.name as string)!;
          called(binding.module, binding.member, args, node);
        } else if (callee.type === "MemberExpression" && (callee.object as AnyNode).type === "Identifier" && bound.has((callee.object as AnyNode).name as string)) {
          const binding = bound.get((callee.object as AnyNode).name as string)!;
          if (binding.member === undefined) called(binding.module, propertyName(callee), args, node);
        }
        break;
      }
      case "MemberExpression": {
        const object = node.object as AnyNode;
        const objectPath = memberPath(object);
        const objectGlobal = globalPath(object);
        if (node.computed && staticString(node.property as AnyNode) === undefined) {
          if (objectPath !== undefined && (GLOBAL_OBJECTS.has(objectPath) || objectGlobal === "" || objectGlobal === "process.env" || (objectGlobal !== undefined && GLOBAL_OBJECTS.has(objectGlobal)))) {
            refuse(`reaches ${objectPath} by a computed name`, node);
          }
        }
        capability(node, parent);
        if (objectGlobal === "module" && propertyName(node) !== "exports") refuse("reaches module beyond module.exports, which can load modules the check can't follow", node);
        if (propertyName(node) === "constructor") refuse("reaches .constructor, which can run code from a string", node);
        if (objectGlobal === "process" && !PROCESS_READABLE.has(propertyName(node) ?? "")) refuse(`reaches process.${propertyName(node) ?? "[computed]"}, which the check can't follow`, node);
        if (objectGlobal === "process" && propertyName(node) === "env") {
          const outer = parent?.type === "MemberExpression" && parent.object === node ? parent : undefined;
          const name = outer === undefined ? undefined : propertyName(outer);
          if (outer === undefined) add(reach.env, "reads every environment variable (keys and tokens among them)", node);
          else if (name !== undefined) add(reach.env, `reads ${name}${SECRET_NAME.test(name) ? " (a key or token)" : ""}`, node);
        }
        break;
      }
      case "Literal": {
        if (typeof node.value === "string") strings(node.value, (node.raw as string | undefined) ?? "", node);
        break;
      }
      case "TemplateElement": {
        const value = node.value as { raw: string; cooked: string | null };
        strings(value.cooked ?? value.raw, value.raw, node);
        break;
      }
    }
    for (const key of Object.keys(node)) {
      if (key === "loc" || key === "start" || key === "end") continue;
      const child = node[key];
      if (Array.isArray(child)) {
        for (const item of child) if (isNode(item)) visit(item, node);
      } else if (isNode(child)) visit(child, node);
    }
  };

  /**
   * Refuse a global the check reads by spelling where its spelling can't be followed: `eval` and
   * `Function` anywhere, a capability that isn't called (`const f = fetch`), and the global
   * object, `process` or `navigator` used other than by reading a member (`const { env } = process`).
   * `typeof` may test for any of them.
   */
  const capability = (node: AnyNode, parent: AnyNode | undefined) => {
    const global = globalPath(node);
    if (global === undefined) return;
    const shown = memberPath(node)!;
    if (global === "eval" || global === "Function") return refuse(`uses ${shown}, which runs code from a string`, node);
    if (CODE_LOADERS.has(global) && !declares(node, parent)) return refuse(`uses ${shown}, which runs code the check can't read`, node);
    if (parent?.type === "UnaryExpression" && parent.operator === "typeof") return;
    if (declares(node, parent)) return;
    const object = global === "" || CAPABILITY_OBJECTS.has(global);
    if (object && !(parent?.type === "MemberExpression" && parent.object === node)) {
      return refuse(`uses ${shown} other than by reading its members, so the check can't follow where it goes`, node);
    }
    if (CAPABILITY_CALLS.has(global) && !((parent?.type === "CallExpression" || parent?.type === "NewExpression") && parent.callee === node)) {
      return refuse(`uses ${shown} other than by calling it, so the check can't follow where it goes`, node);
    }
  };

  /** A network call: what makes it, and the host when its first argument spells one. */
  const networkCall = (what: string, args: readonly AnyNode[], node: Node) => {
    const url = args[0] === undefined ? undefined : staticString(args[0], true);
    const host = url === undefined ? undefined : hostOf(url);
    add(reach.network, host === undefined ? `calls ${what}` : `calls ${what} on ${host}`, node);
  };

  /** Every host a string names, and an encoded payload refused. */
  const strings = (value: string, raw: string, node: Node) => {
    for (const match of value.matchAll(URL_HOST)) add(reach.network, `names ${match[1]!.toLowerCase()}`, node);
    if (value.length >= ENCODED_MIN && ENCODED.test(value)) refuse(`holds a ${value.length}-character encoded string`, node);
    else if ((raw.match(/\\(?:x[0-9a-fA-F]{2}|u[0-9a-fA-F{])/g) ?? []).length > ESCAPES_MAX) refuse("holds a string spelled in escapes", node);
  };

  visit(ast as AnyNode, undefined);
}

function isNode(value: unknown): value is AnyNode {
  return typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";
}

/** Whether an identifier is read as a variable, not a property's or a key's name. */
function isReference(node: AnyNode, parent: AnyNode | undefined): boolean {
  if (parent === undefined) return true;
  if (parent.type === "MemberExpression" && parent.property === node && !parent.computed) return false;
  if ((parent.type === "Property" || parent.type === "MethodDefinition" || parent.type === "PropertyDefinition") && parent.key === node && !parent.computed) {
    return parent.type === "Property" && parent.shorthand === true;
  }
  if (parent.type === "ImportSpecifier" || parent.type === "ExportSpecifier" || parent.type === "LabeledStatement") return false;
  return true;
}

/** Whether an identifier names a local it declares (`const self = this`), which reads no global. */
function declares(node: AnyNode, parent: AnyNode | undefined): boolean {
  if (parent === undefined) return false;
  if (parent.type === "VariableDeclarator" || parent.type === "FunctionDeclaration" || parent.type === "FunctionExpression" || parent.type === "ClassDeclaration" || parent.type === "ClassExpression") {
    if (parent.id === node) return true;
  }
  if (parent.type === "AssignmentPattern" && parent.left === node) return true;
  return Array.isArray(parent.params) && (parent.params as AnyNode[]).includes(node);
}

/** `a.b.c` for a chain of plain names, or `undefined`. */
function memberPath(node: AnyNode): string | undefined {
  if (node.type === "Identifier") return node.name as string;
  if (node.type !== "MemberExpression") return undefined;
  const object = memberPath(node.object as AnyNode);
  const property = propertyName(node);
  return object === undefined || property === undefined ? undefined : `${object}.${property}`;
}

/** A global's path with the global object's own names dropped (`window.self.fetch` is `fetch`, `globalThis` is `""`), or `undefined`. */
function globalPath(node: AnyNode): string | undefined {
  const path = memberPath(node);
  if (path === undefined) return undefined;
  const parts = path.split(".");
  while (parts.length > 0 && GLOBAL_HOLDERS.has(parts[0]!)) parts.shift();
  return parts.join(".");
}

/** A member's name when it is spelled out: `a.b`, `a["b"]`. */
function propertyName(node: AnyNode): string | undefined {
  const property = node.property as AnyNode;
  if (!node.computed) return property.type === "Identifier" ? (property.name as string) : undefined;
  return staticString(property);
}

function importedName(node: AnyNode): string {
  return node.type === "Identifier" ? (node.name as string) : String(node.value);
}

/** A string the code spells out: a literal, or a template with no holes (with `prefix`, the text before the first hole). */
function staticString(node: AnyNode, prefix = false): string | undefined {
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") {
    const quasis = node.quasis as AnyNode[];
    if (quasis.length === 1 || prefix) return ((quasis[0]!.value as { cooked: string | null }).cooked ?? "") || undefined;
  }
  return undefined;
}

/** The host a URL names. */
function hostOf(url: string): string | undefined {
  const match = /^(?:https?|wss?):\/\/([a-z0-9.-]+(?::\d+)?)/i.exec(url);
  return match?.[1]?.toLowerCase();
}

/** What a file call does, by its name: read, write or delete. */
function fileVerb(member: string): string | undefined {
  const name = member.replace(/Sync$/, "");
  if (/^(rm|rmdir|unlink)$/.test(name)) return "deletes files";
  if (/^(write|writeFile|appendFile|mkdir|mkdtemp|copyFile|cp|rename|symlink|link|chmod|chown|lchown|truncate|utimes|createWriteStream|open)$/.test(name)) return "writes files";
  if (/^(read|readFile|readdir|readlink|realpath|stat|lstat|access|exists|opendir|createReadStream|watch|watchFile)$/.test(name)) return "reads files";
  return undefined;
}

/** Bind the names a `require` of a reaching module declares. */
function bindRequire(id: AnyNode, module: string, bound: Map<string, { module: string; member?: string }>): void {
  if (id.type === "Identifier") bound.set(id.name as string, { module });
  else if (id.type === "ObjectPattern") {
    for (const property of id.properties as AnyNode[]) {
      if (property.type !== "Property") continue;
      const key = property.key as AnyNode;
      const value = property.value as AnyNode;
      if (value.type === "Identifier") bound.set(value.name as string, { module, member: key.type === "Identifier" ? (key.name as string) : String(key.value) });
    }
  }
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * A generated position's line in the original file, from esbuild's source map (its `mappings`,
 * base64 VLQ): the last mapped segment at or before the column on that generated line, or the
 * nearest mapped one above it. Not the line's first segment: esbuild maps a line's indentation to
 * where the line before it ended.
 */
function originalLines(mapJson: string): (generated: number, column: number) => number {
  const mappings = (JSON.parse(mapJson) as { mappings: string }).mappings;
  /** Each generated line's segments: its column and its original line, both from 0. */
  const byLine: { column: number; line: number }[][] = [];
  let sourceLine = 0;
  mappings.split(";").forEach((group, index) => {
    const segments: { column: number; line: number }[] = [];
    let column = 0;
    for (const segment of group.split(",")) {
      if (segment === "") continue;
      const fields = decodeVlq(segment);
      column += fields[0]!;
      if (fields.length >= 4) {
        sourceLine += fields[2]!;
        segments.push({ column, line: sourceLine });
      }
    }
    byLine[index] = segments;
  });
  return (generated, column) => {
    const atOrBefore = (byLine[generated - 1] ?? []).filter((segment) => segment.column <= column).at(-1);
    if (atOrBefore !== undefined) return atOrBefore.line + 1;
    for (let line = generated - 2; line >= 0; line--) {
      const last = byLine[line]?.at(-1);
      if (last !== undefined) return last.line + 1;
    }
    return generated;
  };
}

/** One source map segment's fields. */
function decodeVlq(segment: string): number[] {
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (const char of segment) {
    const digit = BASE64.indexOf(char);
    value += (digit & 31) << shift;
    if ((digit & 32) !== 0) {
      shift += 5;
      continue;
    }
    out.push(value & 1 ? -(value >>> 1) : value >>> 1);
    value = 0;
    shift = 0;
  }
  return out;
}
