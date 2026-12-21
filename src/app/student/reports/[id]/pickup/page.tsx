import { Pickup } from "@/features/student/screens";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Pickup id={(await params).id} />; }
