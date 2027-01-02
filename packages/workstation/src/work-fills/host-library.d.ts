/**
 * The host library the *Work* fills re-export from, for the package build, which reads no source
 * paths: the page supplies it at run time (`main.tsx`). The checkout's own typecheck reads the real
 * module through `tsconfig.json`'s paths.
 */
declare module "@flow-state-dev/workstation/work" {
  export const WorkPage: unknown;
  export const WorkSidebar: unknown;
}
