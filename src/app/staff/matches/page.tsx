import { redirect } from "next/navigation";
import { isDemo } from "@/features/recovery/gate";
import { Suggestions } from "@/features/staff/screens";
/** Works with demo data only. There is nothing behind it on a real campus yet. */
export default function Page() {
  if (!isDemo()) redirect("/staff");
  return <Suggestions />;
}
