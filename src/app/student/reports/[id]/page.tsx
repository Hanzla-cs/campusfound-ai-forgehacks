import { ReportDetail } from "@/features/student/screens";
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <ReportDetail id={(await params).id} />; }
