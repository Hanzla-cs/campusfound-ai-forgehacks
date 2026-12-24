"use client";
import { useCallback, useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

/**
 * A form for a server action that is sent once, however often someone clicks or presses Enter while it waits (CF-B001).
 * Next.js queues every extra send behind the first and keeps the old page on screen until the queue is empty. After the first
 * sign-in the queue goes to /auth/session, so impatient clicks looked like an endless loop there. Without scripts it is a plain form.
 */
export function OnceForm({ action, className, children }: { action: (form: FormData) => Promise<void>; className?: string; children: ReactNode }) {
  // `pending` only changes on the next render. This stops a second send in the same instant.
  const sending = useRef(false);
  const settled = useCallback(() => { sending.current = false; }, []);
  return (
    <form action={action} className={className} onSubmit={(e) => { if (sending.current) e.preventDefault(); else sending.current = true; }}>
      <Settled then={settled} />
      {children}
    </form>
  );
}
/** A refused sign-in stays on the page, so the form has to open again. */
function Settled({ then }: { then: () => void }) {
  const { pending } = useFormStatus();
  useEffect(() => { if (!pending) then(); }, [pending, then]);
  return null;
}
export function SendButton({ busy, className = "btn", style, children }: { busy: string; className?: string; style?: CSSProperties; children: ReactNode }) {
  const { pending } = useFormStatus();
  return <button className={className} style={style} disabled={pending}>{pending ? busy : children}</button>;
}
