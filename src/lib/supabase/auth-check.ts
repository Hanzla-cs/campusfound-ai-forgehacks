import { isAuthError } from "@supabase/supabase-js";

/** The sign-in service normally answers in well under a second. */
export const AUTH_TIMEOUT_MS = 5_000;

/** Gives up on a sign-in service that never answers. The abandoned call can't surface later as an unhandled error. */
export async function inTime<T>(work: PromiseLike<T>, ms = AUTH_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Sign-in service timed out")), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/** True only when the service itself refused the session or password. Anything else says nothing about the person. */
export const refusedByAuth = (error: unknown) =>
  isAuthError(error) && typeof error.status === "number" && error.status >= 400 && error.status < 500 && error.status !== 429;
