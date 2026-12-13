/**
 * The page meta tag that says the page sits behind the kit's sign-in, where `POST /sign-out` signs
 * out. The app host writes `<app>-sign-in` into every page it serves with the sign-in on
 * (`signInMeta`, `packages/app/src/host/cli/sign-in.ts`); the Settings screen reads it. A leaf, so the page bundles it alone.
 */
export const SIGN_IN_META = "teammates-sign-in";
