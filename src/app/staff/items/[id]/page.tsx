import { FoundItem } from "@/features/staff/screens";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <FoundItem id={(await params).id} />; }
