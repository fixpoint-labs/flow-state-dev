/** The print as a picture to share: the counts and the lines, and nothing anyone wrote. */
import { drawing } from "./shared/icon";
import { waveOf } from "./wave";
import { type Mark, said } from "./rules";

const WIDE = 1200;
const LINE = 84;
const PAPER = { ground: "#fffdf8", ink: "#1b1a15", quiet: "#5f5b50", line: "#1b1a151a", voice: "#a5609f" } as const;

/** Draw `title` over one line for each of `drafts`, the newest eight. */
export async function pictureOf(title: string, drafts: readonly { readonly marks: readonly Mark[] }[]): Promise<Blob> {
  const lines = drafts.slice(-8);
  const canvas = document.createElement("canvas");
  canvas.width = WIDE * 2;
  canvas.height = (200 + lines.length * LINE + 90) * 2;
  const draw = canvas.getContext("2d");
  if (draw === null) throw new Error("This browser can't draw the picture.");
  const font = getComputedStyle(document.body).fontFamily;
  draw.scale(2, 2);
  draw.fillStyle = PAPER.ground;
  draw.fillRect(0, 0, WIDE, canvas.height / 2);
  draw.fillStyle = PAPER.ink;
  draw.font = `600 40px ${font}`;
  draw.fillText(title, 72, 118, WIDE - 144);
  lines.forEach(({ marks }, at) => {
    const top = 170 + at * LINE;
    draw.strokeStyle = PAPER.line;
    draw.lineWidth = 1;
    draw.beginPath();
    draw.moveTo(72, top);
    draw.lineTo(WIDE - 72, top);
    draw.stroke();
    draw.save();
    draw.translate(72, top + LINE / 2 - 30);
    draw.scale(1.45, 1.5);
    draw.strokeStyle = PAPER.voice;
    draw.lineWidth = 2;
    draw.lineJoin = "round";
    draw.stroke(new Path2D(waveOf(marks)));
    draw.restore();
    draw.fillStyle = PAPER.ink;
    draw.font = `${marks.length === 0 ? 600 : 400} 24px ${font}`;
    draw.textAlign = "right";
    draw.fillText(marks.length === 0 ? "No edits" : said(marks.length), WIDE - 72, top + LINE / 2 + 8);
    draw.textAlign = "left";
  });
  const foot = 170 + lines.length * LINE + 34;
  const icon = new Image();
  icon.src = `data:image/svg+xml,${encodeURIComponent(drawing("picture"))}`;
  await icon.decode();
  draw.drawImage(icon, 72, foot, 40, 40);
  draw.fillStyle = PAPER.quiet;
  draw.font = `500 22px ${font}`;
  draw.fillText("Voice Print", 126, foot + 28);
  return new Promise((done, failed) => canvas.toBlob((blob) => (blob === null ? failed(new Error("The picture couldn't be made.")) : done(blob)), "image/png"));
}

/** Put the picture on the clipboard, or download it where that isn't allowed. Says which. */
export async function sharePicture(title: string, drafts: readonly { readonly marks: readonly Mark[] }[]): Promise<"Copied" | "Downloaded"> {
  const picture = pictureOf(title, drafts);
  try {
    // Handed over unfinished, so the click still counts as the reason in every browser.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": picture })]);
    return "Copied";
  } catch {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await picture);
    link.download = "voice-print.png";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    return "Downloaded";
  }
}
