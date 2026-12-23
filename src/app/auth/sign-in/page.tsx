import { signIn } from "./actions";
const PROBLEM:Record<string,string>={
 busy:"Too many people are signing in right now. Wait a few minutes, then try again.",
 unavailable:"Sign-in is temporarily unavailable. Your password wasn’t checked. Try again in a moment.",
};
export default async function SignIn({searchParams}:{searchParams:Promise<{error?:string}>}){
 const {error}=await searchParams;
 return <main className="mx-auto max-w-md p-8"><h1 className="mb-4 text-2xl font-bold">Sign in to CampusFound</h1>
 <p className="mb-6 text-sm">Use your CampusFound account.</p>
 {error&&<p role="alert" className="mb-4 text-red-700">{PROBLEM[error]??"We couldn’t sign you in. Check your email and password, then try again."}</p>}
 <form action={signIn} className="flex flex-col gap-3">
 <label htmlFor="email">Email</label><input id="email" name="email" required type="email" autoComplete="username" className="rounded border bg-white p-3"/>
 <label htmlFor="password">Password</label><input id="password" name="password" required type="password" autoComplete="current-password" className="rounded border bg-white p-3"/>
 <button className="rounded bg-[var(--cf-primary)] p-3 font-medium text-white">Sign in</button></form></main>;
}
