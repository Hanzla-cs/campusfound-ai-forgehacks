import { Matches } from "@/features/student/screens";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Matches id={(await params).id} />; }
