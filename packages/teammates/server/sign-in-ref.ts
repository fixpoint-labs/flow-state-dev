/**
 * The page meta tag that says the page sits behind `teammates serve`'s sign-in, where `POST /sign-out`
 * signs out. The gateway (`gateway.ts`) writes it into each page it passes on; the Settings screen
 * reads it. A leaf, so neither side pulls in the other's code.
 */
export const SIGN_IN_META = "teammates-sign-in";
