/**
 * A fill imports its stylesheet for its effect alone (`import "./pinned.css"`), as a plugin author
 * writes it; `bundleEntry` builds it. This tells the goals typecheck that such an import is meant.
 */
declare module "*.css";
