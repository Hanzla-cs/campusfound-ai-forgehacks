import { CheckDeposit } from "@/features/staff/screens";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <CheckDeposit id={(await params).id} />; }
