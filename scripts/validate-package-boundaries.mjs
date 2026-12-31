import fs from "node:fs";
import path from "node:path";
import { compilerDeclarationErrors } from "./compiler-declarations.mjs";
import { workspaceManifests } from "./workspace-members.mjs";

const rootDir = process.cwd();
const packages = ["contracts", "core", "engine", "client", "react", "testing", "fsdev", "store-sqlite", "store-postgres", "orchestration", "patterns", "projects", "workforce", "github", "app"];

const packageRules = {
  // The zero-dependency shared layer: imports no workspace package. Its
  // dependency-freeness is additionally guarded by contracts-zero-dep.spec.ts.
  contracts: {
    allow: new Set([]),
    typeOnly: new Set([]),
    deny: new Set(["core", "engine", "client", "react", "testing", "fsdev", "store-sqlite", "store-postgres"])
  },
  core: {
    allow: new Set(["contracts"]),
    typeOnly: new Set([])
  },
  engine: {
    allow: new Set(["contracts", "core"]),
    typeOnly: new Set([]),
    deny: new Set(["client", "react"])
  },
  client: {
    // `contracts` is value-importable; `core` stays type-only for browser code.
    allow: new Set(["contracts", "core"]),
    typeOnly: new Set(["core"]),
    deny: new Set(["engine", "react"])
  },
  react: {
    // `contracts` is value-importable; `core` stays type-only for browser code.
    allow: new Set(["contracts", "core", "client"]),
    typeOnly: new Set(["core"]),
    deny: new Set(["engine"])
  },
  testing: {
    allow: new Set(["contracts", "core", "engine"]),
    typeOnly: new Set([]),
    deny: new Set(["client", "react"])
  },
  // A leaf consumer of published surfaces: the terminal interface reaches for
  // whatever a command needs to drive. Nothing imports `fsdev`, so this list has
  // no cycle to create and no layer to invert — it is an enumeration of what
  // the CLI ships, and it grows as commands do. Contrast the entries above and
  // below, whose `deny` sets encode a refusal; this one encodes none.
  fsdev: {
    allow: new Set(["contracts", "core", "engine", "testing", "store-sqlite", "workforce", "app"]),
    typeOnly: new Set([])
  },
  // The app kit: the runtime readers of an app's `.flow-state/` folder. fsdev
  // calls it, so it never imports fsdev; from the engine it takes the host's
  // atomic write and inbound route contract, and `planKits` (`engine/internal`),
  // so the UI fills it builds are merged exactly as the running app's slots,
  // and the walk's own listing, tree hash and plugin gate (`engine/folder`), so
  // the tree a plugin's `add` shows and enables is the tree the walk reads.
  // The root is open to it for `PrincipalResolutionError`, which lives on that
  // entry alone: the guarded admin flow's resolver refuses a caller with it, and
  // the engine matches it by class. This check gates the specifier, not the names.
  //
  // The client and React are reached only from its `./react` entry
  // (`src/react/`), the page's half of UI slots, as workforce's are.
  app: {
    allow: new Set(["contracts", "core", "engine"]),
    typeOnly: new Set([]),
    deny: new Set(["fsdev", "client", "react"]),
    onlySpecifiers: { engine: new Set(["@flow-state-dev/engine", "@flow-state-dev/engine/host", "@flow-state-dev/engine/internal", "@flow-state-dev/engine/folder"]) },
    allowUnder: {
      dir: "src/react",
      specifiers: new Set(["@flow-state-dev/react", "@flow-state-dev/react/internal", "@flow-state-dev/client"])
    }
  },
  "store-sqlite": {
    allow: new Set(["contracts", "core", "engine"]),
    typeOnly: new Set(["engine"]),
    deny: new Set(["client", "react"])
  },
  // Same layer as store-sqlite, minus one constraint: store-postgres value-imports
  // engine runtime (its in-memory trace store and the live-tail helpers, including
  // the StoreSubscriptionError it throws to callers), where store-sqlite keeps local
  // copies. Making it type-only would mean copying that code and changing the error
  // callers catch. `scheduled` imports are unchecked for both adapters, since
  // `scheduled` is not in `packages`.
  "store-postgres": {
    allow: new Set(["contracts", "core", "engine"]),
    typeOnly: new Set([]),
    deny: new Set(["client", "react"])
  },
  // Core-layer orchestration substrate: depends on core. Must never
  // import patterns or workforce — that would create a cycle with the two
  // layers built on top of it. `client` is allowed for the Inbox's browser
  // client (`@flow-state-dev/orchestration/inbox`, FIX-2133), which answers a
  // hold over the isomorphic client, as workforce's `createWorkforceClient`
  // does; the client imports only core and contracts, so this adds no cycle.
  orchestration: {
    allow: new Set(["contracts", "core", "client"]),
    typeOnly: new Set([]),
    deny: new Set(["engine", "react", "patterns", "workforce"])
  },
  // Compositions built on the task board — may import orchestration, never
  // workforce (a sibling layer, not a dependency). `testing` is type-only: the
  // benchmark adapters on `patterns/benchmark` type against the contract on
  // `testing/benchmark` (an optional peer), and a type import erases at
  // runtime, so patterns never loads testing.
  patterns: {
    allow: new Set(["contracts", "core", "orchestration", "testing"]),
    typeOnly: new Set(["testing"]),
    deny: new Set(["engine", "client", "react", "workforce"])
  },
  // Project entries, their files, the writes on them, and the tools a run on
  // one uses. Workforce depends on this package and passes in which project a
  // run works on (its `runProjectLookup`), so this package never imports
  // workforce: that edge is the cycle the move took away. Its
  // engine import is `engine/host` alone, the inbound transport contract for
  // the connector keys route (`mcp-credentials.ts`), as workforce's is.
  projects: {
    allow: new Set(["contracts", "core", "client", "engine"]),
    typeOnly: new Set([]),
    deny: new Set(["react", "orchestration", "patterns", "workforce"]),
    onlySpecifiers: { engine: new Set(["@flow-state-dev/engine/host"]) }
  },
  // Layer 2 on orchestration — may import orchestration, never patterns.
  // `client` is allowed for `createWorkforceClient`, which finds and starts a
  // worker's sessions over the session client (FIX-1788). The client is
  // isomorphic and imports only core and contracts, so this adds no cycle.
  //
  // One engine import, its Node-only `folder` subpath: the walk primitives
  // every reader of a kit's folder shares, which moved there from workforce's
  // loader so the kit system does not depend on one kit (FIX-2626); it imports
  // only core types and node:fs, so it adds no edge. Any other engine
  // specifier from workforce (the root, `engine/host`, ...) is an error.
  //
  // `projects` is allowed: workforce runs a project's work on its own
  // machinery, calling the projects package, which never imports it back.
  //
  // React is reached only from its `/react` entry (`src/react/`), the
  // components bound to its views (FIX-2627): React is an optional peer, so
  // the package root and every other entry stay free of it.
  workforce: {
    allow: new Set(["contracts", "core", "orchestration", "projects", "client"]),
    typeOnly: new Set([]),
    deny: new Set(["react", "patterns", "github"]),
    allowSubpaths: new Set(["@flow-state-dev/engine/folder"]),
    allowUnder: { dir: "src/react", specifiers: new Set(["@flow-state-dev/react", "@flow-state-dev/react/internal"]) }
  },
  // GitHub, as a kit on workforce and on the work items kit: its service flow fills
  // workforce's `flows` slot, and its pull request type the items' `types` slot.
  // Workforce denies it back, so an app without it gets no GitHub code.
  github: {
    allow: new Set(["contracts", "core", "workforce"]),
    typeOnly: new Set([]),
    deny: new Set(["engine", "client", "react", "orchestration", "patterns"])
  }
};

const importPattern = /(import|export)\s+(type\s+)?(?:[^"']+?\s+from\s+)?["']([^"']+)["']/g;

function walkTsFiles(dirPath, files = []) {
  if (!fs.existsSync(dirPath)) {
    return files;
  }

  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(fullPath, files);
      continue;
    }

    if (entry.isFile() && (fullPath.endsWith(".ts") || fullPath.endsWith(".tsx"))) {
      files.push(fullPath);
    }
  }

  return files;
}

function resolveWorkspacePackage(specifier) {
  const [scope, name] = specifier.split("/");
  if (scope !== "@flow-state-dev") {
    return undefined;
  }

  return packages.includes(name) ? name : undefined;
}

/** How a package is spelled in an import, for error messages. */
function specifierFor(pkg) {
  return `@flow-state-dev/${pkg}`;
}

function detectCycles(graph) {
  const visited = new Set();
  const stack = new Set();
  const cycles = [];

  function dfs(node, pathStack) {
    visited.add(node);
    stack.add(node);
    pathStack.push(node);

    for (const next of graph.get(node) ?? []) {
      if (!visited.has(next)) {
        dfs(next, pathStack);
        continue;
      }

      if (stack.has(next)) {
        const cycleStart = pathStack.indexOf(next);
        cycles.push([...pathStack.slice(cycleStart), next]);
      }
    }

    stack.delete(node);
    pathStack.pop();
  }

  for (const node of graph.keys()) {
    if (!visited.has(node)) {
      dfs(node, []);
    }
  }

  return cycles;
}

const errors = [];
const graph = new Map();

for (const pkg of packages) {
  graph.set(pkg, new Set());

  // Each key is both a directory under packages/ and the name after the scope.
  // If the two drift apart, imports of the package resolve to nothing and the
  // checks below pass without checking it, so the drift itself is the error.
  const manifestPath = path.join(rootDir, "packages", pkg, "package.json");
  const name = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")).name : undefined;
  if (name !== specifierFor(pkg)) {
    errors.push(`packages/${pkg}: expected package name ${specifierFor(pkg)}, found ${name ?? "no package.json"}`);
  }

  const srcDir = path.join(rootDir, "packages", pkg, "src");
  const files = walkTsFiles(srcDir);
  const rules = packageRules[pkg];

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, "utf8");

    for (const match of content.matchAll(importPattern)) {
      const isTypeOnly = match[2] !== undefined;
      const specifier = match[3];
      const targetPkg = resolveWorkspacePackage(specifier);

      if (targetPkg === undefined || targetPkg === pkg) {
        continue;
      }
      // A subpath a package's rules name exactly is allowed on its own, and
      // adds no edge: it stands outside the target's runtime.
      if (rules.allowSubpaths?.has(specifier)) {
        continue;
      }
      // A specifier allowed only under one folder of the package, and only there.
      const under = rules.allowUnder;
      if (under !== undefined && under.specifiers.has(specifier) && filePath.startsWith(path.join(rootDir, "packages", pkg, under.dir) + path.sep)) {
        continue;
      }

      graph.get(pkg).add(targetPkg);

      // An allowed package reached only through the specifiers a rule names.
      const only = rules.onlySpecifiers?.[targetPkg];
      if (only !== undefined && !only.has(specifier)) {
        errors.push(`${filePath}: package ${pkg} may import ${specifierFor(targetPkg)} only as ${[...only].join(", ")}, not ${specifier}`);
      }

      if (rules.deny?.has(targetPkg)) {
        errors.push(`${filePath}: forbidden import from ${specifierFor(targetPkg)}`);
      }

      if (!rules.allow.has(targetPkg)) {
        errors.push(`${filePath}: package ${pkg} is not allowed to import ${specifierFor(targetPkg)}`);
      }

      if (rules.typeOnly.has(targetPkg) && !isTypeOnly) {
        errors.push(`${filePath}: import from ${specifierFor(targetPkg)} must be type-only`);
      }
    }
  }
}

const cycles = detectCycles(graph);
for (const cycle of cycles) {
  errors.push(`circular dependency detected: ${cycle.join(" -> ")}`);
}

// One compiler (scripts/compiler-declarations.mjs has the rule and its exceptions).
const rootTypescript = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")).devDependencies?.typescript;
for (const manifestPath of workspaceManifests(rootDir)) {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, manifestPath), "utf8"));
  errors.push(...compilerDeclarationErrors(manifestPath, manifest, rootTypescript));
}

if (errors.length > 0) {
  for (const error of errors) {
    console.error(error);
  }
  process.exit(1);
}

console.log("package boundary validation passed");
