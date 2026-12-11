/**
 * The coding agents a task can run on, as the `harness` setting names them. A leaf the `teammates`
 * kit's config (`kit.ts`) and the Settings screen both read, so the page bundles it without the kit.
 */
export const HARNESSES = ["claude-code", "codex", "cursor"] as const;
