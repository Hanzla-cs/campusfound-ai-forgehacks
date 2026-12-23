import sharp from "sharp";
import { imageType } from "./images";

/**
 * Decodes the whole photo and writes it again as a plain JPEG. A file that only starts like a photo is refused
 * (null), and hidden data such as the place it was taken is dropped, whoever sent it and however.
 */
export async function cleanPhoto(bytes: Buffer): Promise<Buffer | null> {
  if (!imageType(bytes)) return null;
  try {
    return await sharp(bytes, { failOn: "error", limitInputPixels: 50_000_000 }).rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer();
  } catch {
    return null;
  }
}
