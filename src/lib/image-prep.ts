// Before a portfolio photo uploads (in the browser): phone photos are often
// 3-12 MB and carry EXIF location data. Re-drawing them on a canvas gives a
// smaller JPEG (long edge at most 2560 px) and drops EXIF, including GPS, so
// a vendor's home address never ships with their work. Anything that can't
// be processed uploads exactly as before. Videos and GIFs are left alone.

const MAX_EDGE = 2560;
const QUALITY = 0.85;
const REENCODE = /^image\/(jpeg|jpg|heic|heif|webp)$/i;

/** The long-edge scale for a photo (1 = keep size). Pure, so it's tested. */
export function scaleFor(width: number, height: number, max = MAX_EDGE): number {
  const long = Math.max(width, height);
  return long > max ? max / long : 1;
}

export async function prepareImage(file: File): Promise<File> {
  const big = file.size > 2 * 1024 * 1024;
  if (!(REENCODE.test(file.type) || (file.type === "image/png" && big))) return file;
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const s = scaleFor(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * s);
    canvas.height = Math.round(bitmap.height * s);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
    if (!blob) return file;
    const name = file.name.replace(/\.[^.]+$/, "") + ".jpg";
    return new File([blob], name, { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file;
  }
}
