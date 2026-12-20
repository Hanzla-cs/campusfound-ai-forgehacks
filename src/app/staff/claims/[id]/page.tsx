import { ClaimReview } from "@/features/staff/screens";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <ClaimReview id={(await params).id} />; }
