import { redirect } from "next/navigation";
import { ApiError, identity } from "@/lib/security/api";
import { OnceForm, SendButton } from "@/features/ui/once-form";
import { signOut } from "./sign-out";

/** Where a signed-in account belongs. Only chooses a page: each area and API route checks the role again. */
async function destination(): Promise<string | null> {
  try {
    const { db, user } = await identity();
    const { data, error } = await db.from("memberships").select("role").eq("user_id", user.id).eq("active", true);
    if (error) return null;
    if (data.some((m) => m.role === "staff" || m.role === "institution_admin")) return "/staff";
    return data.some((m) => m.role === "student") ? "/student" : "none";
  } catch (e) {
    return e instanceof ApiError && e.status === 401 ? "/auth/sign-in" : null;
  }
}

/** Sends people to their dashboard after sign-in. Shows a page only when it can't. */
export default async function Session({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const to = error ? "signout" : await destination();
  if (to?.startsWith("/")) redirect(to);
  const [title, text] = to === "signout" ? ["Still signed in", "Sign-out was not confirmed. Try again, or close your browser."]
    : to === "none" ? ["No campus access", "This account doesn’t belong to a campus yet. Sign in with a different account."]
    : ["We couldn’t check your access", "Reload the page to try again."];
  return <main className="mx-auto max-w-md p-8"><h1 className="text-2xl font-bold">{title}</h1>
    <p role="alert" className="my-4">{text}</p>
    <OnceForm action={signOut}><SendButton busy="Signing out…" className="mt-6 rounded border p-3">Sign out</SendButton></OnceForm></main>;
}
