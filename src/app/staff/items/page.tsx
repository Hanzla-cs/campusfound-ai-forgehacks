import { Items } from "@/features/staff/screens";
export default async function Page({ searchParams }: { searchParams: Promise<{ show?: string | string[] }> }) {
  const today = (await searchParams).show === "today";
  return <Items key={String(today)} today={today} />; // The menu link starts again with every item.
}
