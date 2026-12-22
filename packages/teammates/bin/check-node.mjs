// The Node check the `flow-state` command runs before anything else loads, and root `pnpm dev`
// runs on its own before it builds. Node 24 is the one supported version (`.node-version`): an
// older one is refused with one line naming it, rather than failing later inside the SQLite
// module; a newer one is untested and gets a warning. Plain JavaScript with no imports, so any
// Node that can parse an ES module gets the message.
// Keep in step with `.node-version`, this package's `engines.node` and `deploy/install.sh`.
const SUPPORTED = 24;
const major = Number(process.versions.node.split(".")[0]);
if (major < SUPPORTED) {
  process.stderr.write(`Flow State needs Node ${SUPPORTED}; this is Node ${process.versions.node}. Install Node ${SUPPORTED} (https://nodejs.org/en/download, or \`nvm install ${SUPPORTED}\`) and run this again.\n`);
  process.exit(1);
}
if (major > SUPPORTED) {
  process.stderr.write(`Flow State is tested on Node ${SUPPORTED}; this is Node ${process.versions.node}. If something fails, try it on Node ${SUPPORTED}.\n`);
}
