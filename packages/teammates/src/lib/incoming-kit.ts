/**
 * A `.teammates-kit` file on its way to the Kits screen: dropped on the page, picked in the Kits
 * screen, or handed over by the Mac app (its *Install Kit…* menu and a file opened with
 * Teammates). Whoever has the file calls {@link offerKitFile}; the app opens the Kits screen,
 * which takes it with {@link takeOfferedKit} and shows what it adds before anything is installed.
 */

/** The window event an offered file announces itself with. */
export const KIT_OFFERED = "teammates:kit-offered";

/** The extension of a kit file. */
export const KIT_FILE_EXTENSION = ".teammates-kit";

let offered: File | undefined;

/** Offer `file` to the Kits screen. */
export function offerKitFile(file: File): void {
  offered = file;
  window.dispatchEvent(new Event(KIT_OFFERED));
}

/** The file waiting for the Kits screen, taken once. */
export function takeOfferedKit(): File | undefined {
  const file = offered;
  offered = undefined;
  return file;
}

/** Whether a drag carries files, so the page can say it takes a dropped kit. */
export const carriesFiles = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes("Files");

/** The file's bytes as base64, for the admin flow's `inspectKit`. */
export async function base64Of(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}
