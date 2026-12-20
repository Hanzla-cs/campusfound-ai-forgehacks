import Link from "next/link";
export default function Home() {
  return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-5 p-8">
    <div className="text-sm font-semibold text-[var(--cf-primary)]">CampusFound AI</div>
    <h1 className="text-4xl font-bold tracking-tight">Find. Verify. Recover.</h1>
    <p className="text-lg">Shared technical foundation. The student and staff interfaces are being developed by the UI workstream.</p>
    <Link href="/auth/sign-in" className="w-fit rounded-lg bg-[var(--cf-primary)] px-5 py-3 font-medium text-white">Sign in to development environment</Link>
    <p className="text-sm text-gray-600">Synthetic data only. Not a university-operated service.</p>
  </main>;
}
