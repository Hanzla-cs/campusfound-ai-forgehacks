import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { inTime } from "@/lib/supabase/auth-check";

// Refreshes the Supabase session cookie on every matched request.
// Without this, server components cannot persist a refreshed token and
// sign-ins silently expire after the access-token lifetime (~1 hour).
export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  let response = NextResponse.next({ request });
  if (!url || !key) return response; // API routes report NOT_CONFIGURED themselves.

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (entries) => {
        for (const { name, value } of entries) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of entries) response.cookies.set(name, value, options);
      },
    },
  });

  // getUser() validates the token with Supabase Auth and triggers a refresh when needed.
  // Do not add logic between client creation and this call.
  // If the service doesn’t answer, the request goes on: the page or API route checks the session itself and says so.
  await inTime(supabase.auth.getUser()).catch(() => null);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|webp|svg|ico)$).*)"],
};
