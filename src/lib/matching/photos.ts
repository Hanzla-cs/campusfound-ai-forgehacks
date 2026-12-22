import type { ImageResolver, ResolvedImage } from "../../features/matching/providers";
import { imageType } from "../images";

export interface PhotoRow { found_item_id: string; object_path: string }
/** Private storage, read with the server credential. Both calls throw when storage cannot answer. */
export interface PhotoStore {
  /** Photos of these items in this institution, oldest first. */
  list(institutionId: string, itemIds: string[]): Promise<PhotoRow[]>;
  read(path: string): Promise<Buffer>;
}
export interface MatchPhotos {
  readonly studentRef: string;
  /** One photo reference per item that has a photo. */
  itemRefs(itemIds: string[]): Promise<Map<string, string>>;
  readonly resolve: ImageResolver;
}

const STUDENT_REF = "student-photo";

/**
 * Photos for one search. The student's photo stays in memory and is never stored. The resolver
 * reads only the paths this search looked up, so no other reference can reach private storage.
 */
export function matchPhotos(store: PhotoStore, institutionId: string, studentPhoto: Buffer): MatchPhotos {
  const readable = new Set<string>();
  const image = (bytes: Buffer): ResolvedImage | null => {
    const type = imageType(bytes);
    return type && { mimeType: type.mime, base64: bytes.toString("base64") };
  };
  return {
    studentRef: STUDENT_REF,
    async itemRefs(itemIds) {
      const refs = new Map<string, string>();
      for (const { found_item_id: item, object_path: path } of await store.list(institutionId, itemIds)) {
        if (!itemIds.includes(item) || refs.has(item)) continue;
        refs.set(item, path);
        // A path outside the item's own folder still counts as a photo, but is never read, so the item is withheld.
        if (path.startsWith(`${institutionId}/${item}/`.toLowerCase())) readable.add(path);
      }
      return refs;
    },
    async resolve(ref) {
      if (ref === STUDENT_REF) return image(studentPhoto);
      return readable.has(ref) ? image(await store.read(ref)) : null;
    },
  };
}
