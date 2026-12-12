/**
 * The page meta tag that says the page sits behind `teammates serve`'s sign-in, where `POST /sign-out`
 * signs out. The `start` that `serve` fronts writes it into each page it serves (`createAppCli`'s
 * `pageMeta`, `cli/bin.ts`); the Settings screen reads it. A leaf, so the page bundles it alone.
 */
export const SIGN_IN_META = "teammates-sign-in";
