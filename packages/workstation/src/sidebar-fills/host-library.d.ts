/**
 * The host library the built-in fills re-export from, for the package build, which reads no
 * source paths: the page supplies it to its fills at run time (`main.tsx`), so a fill never
 * resolves it. The checkout's own typecheck reads the real module through `tsconfig.json`'s paths.
 */
declare module "@flow-state-dev/workstation/sidebar" {
  export const WorkersSection: unknown;
  export const ContributorsSection: unknown;
  export const PluginTeammatesSection: unknown;
}
