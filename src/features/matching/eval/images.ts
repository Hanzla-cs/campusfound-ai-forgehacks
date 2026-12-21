import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AllowedImageMimeType } from "../config";
import { MAX_IMAGE_BYTES } from "../config";
import type { ImageResolver, ResolvedImage } from "../providers";

const EXT_TO_MIME: Readonly<Record<string, AllowedImageMimeType>> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

/**
 * Creates a sandboxed local-directory `ImageResolver` for offline/CLI multimodal evaluation
 * with synthetic paired photos (e.g. `docs/qa` photos from Member 4).
 * Blocks path traversal outside `rootDir`, unsupported MIME types, and files > 5 MB.
 */
export function createLocalEvalImageResolver(rootDir: string): ImageResolver {
  const resolvedRoot = path.resolve(rootDir);

  return async (imageRef: string): Promise<ResolvedImage | null> => {
    const trimmed = imageRef.trim();
    if (!trimmed || trimmed.includes("\0")) return null;

    const candidatePath = path.resolve(resolvedRoot, trimmed);
    const relative = path.relative(resolvedRoot, candidatePath);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      return null;
    }

    const ext = path.extname(candidatePath).toLowerCase();
    const mimeType = EXT_TO_MIME[ext];
    if (!mimeType) return null;

    try {
      const bytes = await readFile(candidatePath);
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) {
        return null;
      }
      return {
        mimeType,
        base64: bytes.toString("base64"),
      };
    } catch {
      return null;
    }
  };
}
