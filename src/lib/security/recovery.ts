import "server-only";
import { z } from "zod";
import type { Role } from "@/types/contracts";
import { uuid } from "@/types/contracts";
import { ApiError, dbError } from "./api";

export const recoveryStaff: Role[] = ["staff", "institution_admin"];
export const recoveryMembers: Role[] = ["student", ...recoveryStaff];

export function recoveryInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiError(400, "INVALID_INPUT", "Invalid recovery request");
  return parsed.data;
}

export function recoveryId(value: string): string {
  return recoveryInput(uuid, value);
}

export function recoveryResult<T>(
  schema: z.ZodType<T>,
  value: unknown,
  error: { code?: string } | null,
): T {
  if (error?.code === "CF409") throw new ApiError(409, "CONFLICT", "Action conflicts with recovery state or required verification");
  if (error?.code === "CF429") throw new ApiError(429, "RATE_LIMITED", "Claim limit reached. Try again later");
  if (error && ["PGRST202", "42883", "42P01"].includes(error.code ?? "")) {
    throw new ApiError(503, "NOT_CONFIGURED", "Recovery operation is unavailable");
  }
  if (error) dbError(error);
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiError(503, "NOT_CONFIGURED", "Recovery operation could not be confirmed");
  return parsed.data;
}
