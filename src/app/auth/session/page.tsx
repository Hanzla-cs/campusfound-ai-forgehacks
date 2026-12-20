import Link from "next/link";
import { signOut } from "./sign-out";
export default async function Session({searchParams}:{searchParams:Promise<{error?:string}>}){
 const {error}=await searchParams;
 return <main className="mx-auto max-w-md p-8"><h1 className="text-2xl font-bold">Development session</h1>
 {error&&<p role="alert" className="my-4 text-red-700">Sign-out was not confirmed. Retry or close your test browser session.</p>}
 <p className="my-4">Verify current identity and institutional membership using the authenticated endpoint.</p>
 <Link className="underline" href="/api/me">View session identity</Link>
 <form action={signOut}><button className="mt-6 rounded border p-3">Sign out</button></form></main>;
}
