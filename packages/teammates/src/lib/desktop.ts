/**
 * The Mac app's side of the page: what its preload puts on `window` for the page to listen to. In a
 * browser there is none, and the page runs as it always does. The Mac app's preload implements this
 * contract (`apps/teammates-mac/src/preload.ts`), holding anything sent before the page listens.
 */

/** The global the Mac app's preload sets. */
export const DESKTOP_GLOBAL = "teammatesDesktop";

/** What the Mac app hands the page. Each `on…` returns the function that stops listening. */
export interface DesktopBridge {
  /** A `.teammates-kit` file opened from Finder or picked with *Install Kit…*: its name and bytes. */
  onKitFile(handler: (name: string, bytes: Uint8Array) => void): () => void;
  /** A menu item that opens a screen in the conversation's place: `settings` or `kits`. */
  onOpenScreen(handler: (screen: string) => void): () => void;
}

/** The Mac app's bridge, when the page runs inside it. */
export function desktopBridge(): DesktopBridge | undefined {
  return (globalThis as { [DESKTOP_GLOBAL]?: DesktopBridge })[DESKTOP_GLOBAL];
}
