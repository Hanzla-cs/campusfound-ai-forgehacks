"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { RecoveryError } from "@/features/recovery/client";
import { Icon } from "@/features/ui/parts";

const TYPES = "image/jpeg,image/png,image/webp";
/**
 * Two ways to add a photo on a phone. One input can't offer both: with `capture` Android and iPhone open only the camera,
 * and without it Chrome on Android 14 and later opens only the gallery. Computers get one button.
 */
export function PhotoField({ label, children }: { label: string; children: ReactNode }) {
  const camera = useRef<HTMLInputElement>(null), gallery = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState(false);
  useEffect(() => {
    const form = gallery.current?.form, clear = () => setChosen(false);
    form?.addEventListener("reset", clear);
    return () => form?.removeEventListener("reset", clear);
  }, []);
  // Cancelling a picker empties its input, so look at both. Only the newest choice counts.
  const pick = (used: HTMLInputElement, other: HTMLInputElement | null) => {
    if (used.files?.length && other) other.value = "";
    setChosen(Boolean(used.files?.length || other?.files?.length));
  };
  const remove = () => { for (const input of [camera.current, gallery.current]) if (input) input.value = ""; setChosen(false); };
  return (
    <fieldset className="field photo-field">
      <legend>{label}</legend>
      <small>{children}</small>
      <div className="row">
        <label className="btn plain camera"><Icon name="camera" />Take a photo<input ref={camera} className="sr-only" type="file" name="photo" accept={TYPES} capture="environment" onChange={(e) => pick(e.currentTarget, gallery.current)} /></label>
        <label className="btn plain">Choose a photo<input ref={gallery} className="sr-only" type="file" name="photo" accept={TYPES} onChange={(e) => pick(e.currentTarget, camera.current)} /></label>
      </div>
      <div className="between" role="status">{chosen && <><span className="row"><Icon name="check" size={18} />Photo added</span><button type="button" className="btn quiet" onClick={remove}>Remove photo</button></>}</div>
    </fieldset>
  );
}

/** Makes the photo small enough to send. Drawing it again also drops hidden data such as the place it was taken. */
export async function preparePhoto(file: File): Promise<Blob> {
  const image = await createImageBitmap(file).catch(() => { throw new RecoveryError("INVALID_INPUT", "We couldn’t read this photo. Use a JPEG, PNG or WebP."); });
  const scale = Math.min(1, 1600 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!blob) throw new RecoveryError("INVALID_INPUT", "We couldn’t prepare this photo.");
  return blob;
}
export const photoIn = (form: FormData) => { return form.getAll("photo").find((file): file is File => file instanceof File && file.size > 0) ?? null; };
