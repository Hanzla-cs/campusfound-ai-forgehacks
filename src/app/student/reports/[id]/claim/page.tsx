import { redirect } from "next/navigation";
import { Claim } from "@/features/student/screens";
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ item?: string | string[] }> }) {
  const { id } = await params, { item } = await searchParams;
  if (typeof item !== "string") redirect(`/student/reports/${id}/matches`);
  return <Claim id={id} item={item} />;
}
