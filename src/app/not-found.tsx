import type { Metadata } from "next";
import Link from "next/link";
import { archivo } from "@/features/ui/font";
import { Brand, TagShape } from "@/features/ui/parts";
import "@/features/ui/ui.css";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className={`cf ${archivo.variable}`}>
      <main className="lost-page">
        <Brand href="/" />
        <TagShape>
          <div className="stack">
            <h1>We can’t find this page</h1>
            <p>The address may be wrong, or the page has moved.</p>
            {/* Signed in, this opens the person's own home. Signed out, it opens sign-in. */}
            <Link className="btn" href="/auth/session" prefetch={false}>Go to my home page</Link>
          </div>
        </TagShape>
      </main>
    </div>
  );
}
