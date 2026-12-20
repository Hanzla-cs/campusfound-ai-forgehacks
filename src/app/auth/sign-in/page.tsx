import { signIn } from "./actions";
export default async function SignIn({searchParams}:{searchParams:Promise<{error?:string}>}){
 const {error}=await searchParams;
 return <main className="mx-auto max-w-md p-8"><h1 className="mb-4 text-2xl font-bold">Development sign in</h1>
 <p className="mb-6 text-sm">Use a provisioned synthetic test account only.</p>
 {error&&<p role="alert" className="mb-4 text-red-700">Unable to sign in. Verify development configuration and credentials.</p>}
 <form action={signIn} className="flex flex-col gap-3">
 <label htmlFor="email">Email</label><input id="email" name="email" required type="email" autoComplete="username" className="rounded border bg-white p-3"/>
 <label htmlFor="password">Password</label><input id="password" name="password" required type="password" autoComplete="current-password" className="rounded border bg-white p-3"/>
 <button className="rounded bg-[var(--cf-primary)] p-3 font-medium text-white">Sign in</button></form></main>;
}
