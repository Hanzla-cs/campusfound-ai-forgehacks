import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { StudentShell } from "@/features/student/screens";
import { Area } from "@/features/ui/area";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "CampusFound", description: "Get your lost things back from the campus desk.", appleWebApp: { capable: true, title: "CampusFound" } };
export const viewport: Viewport = { themeColor: "#e9ebf5", viewportFit: "cover" };
export default function StudentLayout({ children }: { children: ReactNode }) {
  return <Area roles={["student"]}><StudentShell>{children}</StudentShell></Area>;
}
