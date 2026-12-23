import type { ImageResolver, ResolvedImage } from "../../features/matching/providers";
import { cleanPhoto } from "../photo";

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
  /** Each item's first photo, with the ones to try when it turns out to be damaged. */
  const readable = new Map<string, string[]>();
  const image = async (bytes: Buffer): Promise<ResolvedImage | null> => {
    const clean = await cleanPhoto(bytes);
    return clean && { mimeType: "image/jpeg", base64: clean.toString("base64") };
  };
  return {
    studentRef: STUDENT_REF,
    async itemRefs(itemIds) {
      const refs = new Map<string, string>();
      for (const { found_item_id: item, object_path: path } of await store.list(institutionId, itemIds)) {
        if (!itemIds.includes(item)) continue;
        // A path outside the item's own folder still counts as a photo, but is never read, so the item is withheld.
        const own = path.startsWith(`${institutionId}/${item}/`.toLowerCase()), first = refs.get(item);
        if (first === undefined) { refs.set(item, path); if (own) readable.set(path, [path]); }
        else if (own) readable.get(first)?.push(path);
      }
      return refs;
    },
    async resolve(ref) {
      if (ref === STUDENT_REF) return image(studentPhoto);
      for (const path of readable.get(ref) ?? []) {
        const usable = await image(await store.read(path));
        if (usable) return usable;
      }
      return null;
    },
  };
}
