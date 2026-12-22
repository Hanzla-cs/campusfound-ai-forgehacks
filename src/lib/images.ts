/** Below the 4.5 MB request limit of the hosting platform. */
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

/** The type comes from the bytes, never from the client's header or file name. */
export function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { ext: "jpg", mime: "image/jpeg" } as const;
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return { ext: "png", mime: "image/png" } as const;
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return { ext: "webp", mime: "image/webp" } as const;
  return null;
}
