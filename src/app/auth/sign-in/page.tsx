import type { Metadata, Viewport } from "next";
import { archivo } from "@/features/ui/font";
import { OnceForm, SendButton } from "@/features/ui/once-form";
import { Brand, ErrorNote, Icon } from "@/features/ui/parts";
import "@/features/ui/ui.css";
import { signIn } from "./actions";
import { PasswordField } from "./password";

export const metadata: Metadata = { title: "Sign in to CampusFound" };
export const viewport: Viewport = { themeColor: "#ffffff", viewportFit: "cover" };
const PROBLEM: Record<string, string> = {
  busy: "Too many people are signing in right now. Wait a few minutes, then try again.",
  unavailable: "Sign-in is temporarily unavailable. Your password wasn’t checked. Try again in a moment.",
};
const PROMISES = [["search", "Intelligent matching"], ["shield", "Verified ownership"], ["box", "Secure handover"]] as const;

export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <div className={`cf ${archivo.variable}`}>
      <main className="signin">
        <section className="signin-form" aria-labelledby="signin-title">
          <Brand href="/" />
          <div className="signin-title">
            <h1 id="signin-title">Welcome back.</h1>
            <p className="mute">Sign in to your campus recovery workspace.</p>
          </div>
          {error && <ErrorNote message={PROBLEM[error] ?? "We couldn’t sign you in. Check your email and password, then try again."} />}
          <OnceForm action={signIn} className="stack">
            <div className="field">
              <label htmlFor="email">Email address</label>
              <div className="with-icon"><Icon name="mail" size={20} /><input id="email" name="email" required type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="Enter your email" className="input" /></div>
            </div>
            <PasswordField />
            <SendButton busy="Signing in…">Sign in<Icon name="arrow" size={20} /></SendButton>
          </OnceForm>
          <p className="mute signin-foot">Demo environment. Authorized test accounts only. Not a university-operated service.</p>
        </section>
        {/* Left out on phones, where its photo isn't downloaded either. */}
        <aside className="signin-about" aria-label="About CampusFound">
          <h2>Lost something? Let’s bring it back.</h2>
          <p>AI-assisted matching and accountable campus recovery.</p>
          <ul>{PROMISES.map(([icon, text]) => <li key={icon}><Icon name={icon} size={30} />{text}</li>)}</ul>
        </aside>
      </main>
    </div>
  );
}
