/**
 * An image file as a teammate's avatar (`server/avatar.ts`): its middle square, scaled down to
 * twice the largest avatar's size, so a photo costs a few KB on the teammate's roster row.
 */
import { isAvatarPicture } from "../../server/avatar.ts";

/** Sharp at 38px, the largest avatar, on a high-density screen. */
const SIDE = 96;

/** @throws Error, in words for the user, when the file isn't an image this browser can draw. */
export async function avatarFromFile(file: Blob): Promise<string> {
  const refused = new Error("That file can't be read as a picture. Pick a PNG, JPEG, WebP or SVG.");
  const address = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(refused);
    reader.readAsDataURL(file);
  });
  const image = new Image();
  image.src = address;
  await image.decode().catch(() => {
    throw refused;
  });
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const { naturalWidth: width, naturalHeight: height } = image;
  const side = Math.min(width, height);
  const draw = canvas.getContext("2d");
  if (draw === null || side === 0) throw refused;
  draw.imageSmoothingQuality = "high";
  draw.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, SIDE, SIDE);
  // A browser that can't write WebP writes a PNG, which this size keeps under the limit too.
  const picture = canvas.toDataURL("image/webp", 0.9);
  if (!isAvatarPicture(picture)) throw refused;
  return picture;
}
