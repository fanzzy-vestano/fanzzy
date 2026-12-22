export const maximumStoreImageBytes = 10 * 1024 * 1024;

// The file picker accept attribute is only a hint. Check the file before any
// conversion or storage request, including callers that bypass the picker.
export async function validateStoreImage(file: File): Promise<void> {
  if (!file.size) throw new Error("Choose a non-empty image.");
  if (file.size > maximumStoreImageBytes) throw new Error("Image must be 10 MB or smaller.");
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  const valid = file.type === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    : file.type === "image/png" ? [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)
    : file.type === "image/webp" ? ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP"
    : file.type === "image/gif" ? ["GIF87a", "GIF89a"].includes(ascii(0, 6))
    : false;
  if (!valid) throw new Error("Choose a valid PNG, JPG, WebP or GIF image.");
}

// New category/banner uploads should not reintroduce multi-megabyte PNGs.
// Unsupported/animated formats and failed conversions keep the original file.
export async function prepareStoreImage(file: File, folder: string): Promise<File> {
  if ((folder !== "categories" && folder !== "collections" && folder !== "homepage") ||
      !["image/jpeg", "image/png"].includes(file.type) ||
      typeof document === "undefined" || typeof createImageBitmap === "undefined") return file;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file);
    const limit = folder === "homepage" ? 1920 : 960;
    const scale = Math.min(1, limit / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.84));
    if (!blob || blob.size >= file.size || blob.type !== "image/webp") return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, "")}.webp`, { type: blob.type });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}
