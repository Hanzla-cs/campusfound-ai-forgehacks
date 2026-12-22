import { randomUUID } from "node:crypto";
import { ApiError, boundedBody, dbError, failure, institutionParam, sameOrigin, scoped, success } from "@/lib/security/api";
import { recoveryId, recoveryResult, recoveryStaff } from "@/lib/security/recovery";
import { uuid, type ItemImage } from "@/types/contracts";

type Ctx = { params: Promise<{ id: string }> };
const bucket = "campusfound-items";
const maxBytes = 4 * 1024 * 1024; // Below the 4.5 MB request limit of the hosting platform.

// The type comes from the bytes, never from the client's header or file name.
function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { ext: "jpg", mime: "image/jpeg" };
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return { ext: "png", mime: "image/png" };
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return { ext: "webp", mime: "image/webp" };
  throw new ApiError(400, "INVALID_INPUT", "Use a JPEG, PNG or WebP photo");
}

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
    const bytes = await boundedBody(req, maxBytes);
    const { ext, mime } = imageType(bytes);
    const path = `${institutionId.toLowerCase()}/${id.toLowerCase()}/${randomUUID()}.${ext}`;
    const upload = await db.storage.from(bucket).upload(path, bytes, { contentType: mime, upsert: false });
    if (upload.error) throw new ApiError(403, "FORBIDDEN", "Photo could not be stored for this item");
    const { data, error } = await db.rpc("cf_attach_item_image", { p_institution_id: institutionId, p_item_id: id, p_path: path });
    return success({ id: recoveryResult(uuid, data, error) }, 201);
  } catch (error) {
    return failure(error);
  }
}
