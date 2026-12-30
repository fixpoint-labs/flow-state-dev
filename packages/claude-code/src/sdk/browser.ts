/**
 * `@flow-state-dev/claude-code/browser`: the names a browser component needs
 * from this package, and nothing that runs Claude Code. The package root
 * imports Node built-ins; import from here in a client component instead.
 */
export { CLAUDE_CODE_LOADED, readClaudeCodeLoaded, type ClaudeCodeLoaded } from "./loaded";
