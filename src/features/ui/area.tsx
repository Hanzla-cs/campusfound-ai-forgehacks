import { Archivo } from "next/font/google";
import Link from "next/link";
import type { ReactNode } from "react";
import { gate } from "@/features/recovery/gate";
import { RecoveryProvider } from "@/features/recovery/provider";
import type { Role } from "@/types/contracts";
import "./ui.css";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo" });
const BLOCKED = {
  forbidden: ["You don’t have access to this area", "Sign in with an account that belongs here."],
  not_configured: ["CampusFound isn’t connected yet", "The development backend has no configuration. Set it in .env.local, or run the labeled demo with NEXT_PUBLIC_CF_DEMO=1."],
  error: ["We couldn’t check your access", "Reload the page to try again."],
} as const;

/** Checks access on the server, then sets up the data client for everything inside. */
export async function Area({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const g = await gate(roles);
  if (g.state !== "ok") {
    const [title, text] = BLOCKED[g.state];
    return <div className={`cf ${archivo.variable}`}><main className="stack" style={{ maxWidth: 480, margin: "0 auto", padding: "64px 20px" }}><h1>{title}</h1><p>{text}</p><Link className="btn" href="/auth/sign-in">Sign in</Link></main></div>;
  }
  return <div className={`cf ${archivo.variable}`}><RecoveryProvider demo={g.demo} institutionId={g.institutionId}>{children}</RecoveryProvider></div>;
}
