/** Makes the photo small enough to send. Drawing it again also drops hidden data such as the place it was taken. */
export async function preparePhoto(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new Error("We couldn’t read this photo. Use a JPEG, PNG or WebP."); });
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!blob) throw new Error("We couldn’t prepare this photo.");
  return blob;
}
export const photoIn = (form: FormData) => { const file = form.get("photo"); return file instanceof File && file.size ? file : null; };
