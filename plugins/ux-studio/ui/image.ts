/** An image file, read as one the server takes. */
import { MOST } from "./rules";

export type Image = { readonly name: string; readonly base64: string; readonly width: number; readonly height: number };
/** Read an image file: no larger than it needs to be, and in a type every reader knows. */
export async function readImage(file: File, most = { width: 2_000, height: 8_000 }): Promise<Image> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`${file.name} isn't a picture this browser can open.`);
  });
  const by = Math.min(1, most.width / bitmap.width, most.height / bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * by));
  canvas.height = Math.max(1, Math.round(bitmap.height * by));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  let data = canvas.toDataURL("image/png");
  if (data.length > MOST.fileBytes) data = canvas.toDataURL("image/jpeg", 0.88);
  return { name: file.name.slice(0, 200) || "Image", base64: data.slice(data.indexOf(",") + 1), width: canvas.width, height: canvas.height };
}
