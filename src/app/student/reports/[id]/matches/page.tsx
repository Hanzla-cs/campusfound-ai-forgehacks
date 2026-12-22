import { Matches } from "@/features/student/screens";
import { photoMatchingReady } from "@/lib/matching/engine";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <Matches id={(await params).id} photos={photoMatchingReady()} />; }
