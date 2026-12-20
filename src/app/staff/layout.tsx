import type { Metadata } from "next";
import type { ReactNode } from "react";
import { StaffShell } from "@/features/staff/screens";
import { Area } from "@/features/ui/area";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "CampusFound campus desk" };
export default function StaffLayout({ children }: { children: ReactNode }) {
  return <Area roles={["staff", "institution_admin"]}><StaffShell>{children}</StaffShell></Area>;
}
