import type { Metadata } from "next";
import { archivo } from "@/features/ui/font";
import { OnceForm, SendButton } from "@/features/ui/once-form";
import { Brand, ErrorNote, Icon, TagShape } from "@/features/ui/parts";
import "@/features/ui/ui.css";
import { signIn } from "./actions";
import { PasswordField } from "./password";

export const metadata: Metadata = { title: "Sign in to CampusFound" };
const PROBLEM: Record<string, string> = {
  busy: "Too many people are signing in right now. Wait a few minutes, then try again.",
  unavailable: "Sign-in is temporarily unavailable. Your password wasn’t checked. Try again in a moment.",
};
const STEPS = [
  ["Report", "Say what you lost and where."],
  ["Verify", "Show the desk that it’s yours."],
  ["Return", "Pick it up with your pass."],
];

export default async function SignIn({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <div className={`cf ${archivo.variable}`}>
      <main className="signin">
        <Brand href="/" />
        <div className="signin-text">
          <h1>Welcome to CampusFound</h1>
          <p>Secure access to your campus recovery platform.</p>
          <ol>{STEPS.map(([title, text]) => <li key={title}><strong>{title}</strong>{text}</li>)}</ol>
        </div>
        <OnceForm action={signIn}>
          <TagShape stub={<div className="row small"><Icon name="lock" size={20} /><p>Only campus desk staff see the proof you send.</p></div>}>
            <div className="stack">
              {error && <ErrorNote message={PROBLEM[error] ?? "We couldn’t sign you in. Check your email and password, then try again."} />}
              <div className="field"><label htmlFor="email">Email</label><input id="email" name="email" required type="email" autoComplete="username" className="input" /></div>
              <PasswordField />
              <SendButton busy="Signing in…">Sign in securely</SendButton>
            </div>
          </TagShape>
        </OnceForm>
        <p className="mute signin-foot">Synthetic data only. Not a university-operated service.</p>
      </main>
    </div>
  );
}
