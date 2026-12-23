import { createHash } from "node:crypto";
import { ApiError, boundedBody, dbError, failure, institutionParam, sameOrigin, scoped, success } from "@/lib/security/api";
import { recoveryId, recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { MAX_PHOTO_BYTES } from "@/lib/images";
import { cleanPhoto } from "@/lib/photo";
import { uuid, type ItemImage } from "@/types/contracts";

type Ctx = { params: Promise<{ id: string }> };
const bucket = "campusfound-items";
/** The photo names its own file, so the same photo sent twice is one photo. */
const nameOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");

export async function GET(req: Request, { params }: Ctx) {
  try {
    const id = recoveryId((await params).id);
    const institutionId = institutionParam(req);
    const { db } = await scoped(institutionId, recoveryStaff);
    const { data, error } = await db.from("item_images").select("id,object_path,created_at")
      .eq("institution_id", institutionId).eq("found_item_id", id).order("created_at");
    if (error) dbError(error);
    const rows = data ?? [];
    if (!rows.length) return success<ItemImage[]>([]);
    const signed = await db.storage.from(bucket).createSignedUrls(rows.map((row) => row.object_path), 60);
    if (signed.error) throw new ApiError(503, "NOT_CONFIGURED", "Photos are unavailable");
    return success<ItemImage[]>(rows.map((row, i) => {
      const { signedUrl: url, error: failed } = signed.data[i];
      if (failed || !url) throw new ApiError(503, "NOT_CONFIGURED", "Photos are unavailable");
      return { id: row.id, url, created_at: row.created_at };
    }));
  } catch (error) {
    return failure(error);
  }
}

// Body is the raw image. Uploads use the staff member's own session, so storage policies apply.
export async function POST(req: Request, { params }: Ctx) {
  try {
    sameOrigin(req);
    const id = recoveryId((await params).id);
    const institutionId = institutionParam(req);
    if (!req.headers.get("content-type")?.toLowerCase().startsWith("image/")) throw new ApiError(400, "INVALID_INPUT", "Image required");
    const { db } = await scoped(institutionId, recoveryStaff);
    const bytes = await cleanPhoto(await boundedBody(req, MAX_PHOTO_BYTES));
    if (!bytes) throw new ApiError(400, "INVALID_INPUT", "Use a JPEG, PNG or WebP photo");
    const path = `${institutionId.toLowerCase()}/${id.toLowerCase()}/${nameOf(bytes)}.jpg`;
    const saved = async () => {
      const { data, error } = await db.from("item_images").select("id").eq("institution_id", institutionId).eq("object_path", path).maybeSingle();
      if (error) dbError(error);
      return data && success({ id: data.id as string }, 201);
    };
    const before = await saved();
    if (before) return before;
    const upload = await db.storage.from(bucket).upload(path, bytes, { contentType: "image/jpeg", upsert: false });
    // 409: the file is there from an earlier try that never got as far as the record.
    if (upload.error && String((upload.error as { statusCode?: string }).statusCode) !== "409") {
      // Storage reports a refused upload with the code 403 inside a 400 answer. Anything else means storage itself failed.
      const { statusCode } = upload.error as { statusCode?: string };
      if (String(statusCode) === "403") throw new ApiError(403, "FORBIDDEN", "Photo could not be stored for this item");
      throw new ApiError(503, "NOT_CONFIGURED", "Photos are unavailable");
    }
    const { data, error } = await db.rpc("cf_attach_item_image", { p_institution_id: institutionId, p_item_id: id, p_path: path });
    if (error) { const other = await saved(); if (other) return other; }
    return success({ id: recoveryResult(uuid, data, error) }, 201);
  } catch (error) {
    return failure(error);
  }
}
