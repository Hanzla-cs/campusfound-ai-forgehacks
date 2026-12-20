"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { signOut } from "@/app/auth/session/sign-out";
import { tagNumber, type CaseView, type RecoveryClient, type Stage } from "@/features/recovery/client";
import { resetDemo } from "@/features/recovery/demo";
import { useAction, useLoad, useRecovery } from "@/features/recovery/provider";
import { Brand, ErrorNote, Icon, ItemFields, ItemPicture, ItemTag, Loading, Progress, readItemFields, Reasons, TagShape, TagString, when } from "@/features/ui/parts";

const TABS = [["Home", "/student", "home"], ["Reports", "/student/reports", "list"], ["Activity", "/student/activity", "activity"], ["Profile", "/student/profile", "person"]] as const;

export function StudentShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <div className="student">
      <main>{children}</main>
      <nav className="tabs" aria-label="Main">
        {TABS.map(([label, href, icon]) => {
          const on = href === "/student" ? path === href : path.startsWith(href);
          return <Link key={href} href={href} aria-current={on ? "page" : undefined}><Icon name={icon} />{label}</Link>;
        })}
      </nav>
    </div>
  );
}
function DemoLabel() { return useRecovery().demo ? <span className="demo">Demo data</span> : null; }
function Top({ back, href }: { back: string; href: string }) {
  return <div className="topbar"><Link className="back" href={href}><Icon name="back" />{back}</Link><DemoLabel /></div>;
}

const allCases = (c: RecoveryClient) => c.cases();
const STATUS_TEXT: Record<Stage, [string, string]> = {
  reported: ["Looking for it", "We’ll show a match here when the desk has one."],
  match: ["Possible match", "Check if one of them is yours."],
  review: ["In review", "The campus desk is checking your proof."],
  ready: ["Ready for pickup", "Open your pickup pass."],
  returned: ["Returned", "It’s back with you."],
};
function statusOf(c: CaseView): [string, string] {
  if (c.closed) return ["Closed", "This report is closed."];
  if (c.notice === "expired") return ["Pass expired", "Ask the campus desk for a new one."];
  if (c.notice === "rejected") return ["Claim not approved", "Your report is still open."];
  return STATUS_TEXT[c.stage];
}
const place = (c: CaseView) => [c.locationName, when(c.report.occurred_at)].filter(Boolean).join(", ");
const nextHref = (c: CaseView) => `/student/reports/${c.report.id}${c.stage === "ready" ? "/pickup" : c.stage === "match" ? "/matches" : ""}`;

/* ---------- Home ---------- */
export function Home() {
  const { data, error, reload } = useLoad(allCases);
  const active = data?.find((c) => c.stage !== "returned" && !c.closed) ?? data?.[0];
  return (
    <>
      <div className="topbar"><Brand href="/student" /><DemoLabel /></div>
      <h1 style={{ fontSize: 36 }}>Lost something on campus?</h1>
      <div className="pair">
        <Link className="btn" href="/student/report/lost">I lost something</Link>
        <Link className="btn plain" href="/student/report/found">I found something</Link>
      </div>
      {error && <ErrorNote message={error.message} retry={reload} />}
      {!data && !error && <Loading />}
      {data && !active && <p className="mute">When you report something, its tag appears here.</p>}
      {active && (
        <section aria-label="Your tag">
          <h2 style={{ marginBottom: -14 }}>Your tag</h2>
          <Link href={nextHref(active)} style={{ textDecoration: "none", display: "block" }}>
            <ItemTag id={active.report.id} name={active.report.description} category={active.report.category} stage={active.stage} detail={place(active)}
              stub={<><strong style={{ fontSize: 17 }}>{statusOf(active)[0]}</strong><p className="small">{statusOf(active)[1]}</p></>} />
          </Link>
        </section>
      )}
      <Link href="/student/report/found" className="side-tag slogan"><span className="grow"><strong>Small acts. Big impact.</strong><br />Found something? Help it get home.</span><Icon name="next" size={20} /></Link>
      <PreparedPopup />
    </>
  );
}

/* ---------- Be prepared popup ---------- */
const SEEN = "cf-prepared-seen";
const noop = () => () => {};
const unseen = () => { try { return localStorage.getItem(SEEN) !== "1"; } catch { return false; } };
function Tips() {
  return (
    <ul className="tips">
      <li><i><Icon name="camera" size={24} /></i><span><strong>Take a photo</strong>Backpack, laptop, earbuds.</span></li>
      <li><i><Icon name="eye" size={24} /></i><span><strong>Remember a hidden mark</strong>A scratch or sticker only you know.</span></li>
      <li><i><Icon name="phone" size={24} /></i><span><strong>Keep it on your own phone</strong>We don’t store these photos.</span></li>
    </ul>
  );
}
function PreparedPopup() {
  const show = useSyncExternalStore(noop, unseen, () => false);
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  useEffect(() => { if (show && !ref.current?.open) ref.current?.showModal(); }, [show]);
  const remember = () => { try { localStorage.setItem(SEEN, "1"); } catch { /* It will simply show again next time. */ } };
  if (!show) return null;
  return (
    <dialog ref={ref} className="cf-popup" aria-labelledby="prepared-title" onClose={remember}>
      <div className="tag-wrap" style={{ color: "#fff" }}>
        <TagString />
        <div className="tag" style={{ color: "#10182e" }} data-stage="reported">
          <span className="tag-hole" style={{ borderColor: "#b7a3ff" }} />
          <button type="button" className="close" aria-label="Close" onClick={() => ref.current?.close()}><Icon name="close" size={24} /></button>
          <div className="tag-body stack" style={{ gap: 18 }}>
            <h2 id="prepared-title">Be prepared before it’s lost</h2>
            <Tips />
            <div className="stack" style={{ gap: 2 }}>
              <button type="button" className="btn" onClick={() => { remember(); router.push("/student/protect"); }}>Show me how</button>
              <button type="button" className="btn quiet" onClick={() => ref.current?.close()}>Maybe later</button>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
export function Protect() {
  return (
    <>
      <Top back="Profile" href="/student/profile" />
      <h1>Be prepared before it’s lost</h1>
      <p className="mute">Two minutes now can help you get a lost item back later.</p>
      <div className="card"><Tips /></div>
      <div className="card stack">
        <h2>What makes good proof</h2>
        <Reasons items={["A mark, stain or sticker nobody else can see", "Something inside, like a notebook or a patch", "The last few characters of a serial number"]} />
      </div>
      <div className="note"><Icon name="lock" /><p>Don’t photograph ID cards, bank cards or the cut of a key.</p></div>
    </>
  );
}

/* ---------- Report ---------- */
export function ReportLost() {
  const client = useRecovery();
  const router = useRouter();
  const { data: locations } = useLoad(useCallback((c: RecoveryClient) => c.locations(), []));
  const { busy, error, run } = useAction();
  const [invalid, setInvalid] = useState("");
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    let input: ReturnType<typeof readItemFields>;
    try { input = readItemFields(new FormData(e.currentTarget)); setInvalid(""); } catch (err) { setInvalid((err as Error).message); return; }
    void run(async () => { const r = await client.createReport(input); router.push(`/student/reports/${r.id}`); });
  };
  return (
    <>
      <Top back="Report a lost item" href="/student" />
      <h1>Fill in your tag</h1>
      <form onSubmit={submit} className="stack">
        <TagShape><div className="stack line">
          <ItemFields locations={locations ?? []} whatLabel="What is it?" whereLabel="Where did you last have it?" whenLabel="When did you last have it?" />
        </div></TagShape>
        <p className="mute small">Leave out ID numbers and passwords.</p>
        {(invalid || error) && <ErrorNote message={invalid || error!.message} />}
        <button className="btn" disabled={busy}>{busy ? "Creating your tag…" : "Create my tag"}</button>
      </form>
    </>
  );
}
export function ReportFound() {
  return (
    <>
      <Top back="Home" href="/student" />
      <h1>Take it to the campus desk</h1>
      <p>Staff there keep it safe and find the owner.</p>
      <div className="card"><ol className="stack" style={{ listStyle: "decimal", paddingLeft: 20 }}>
        <li>Keep the item as you found it.</li>
        <li>Bring it to a campus desk or campus security.</li>
        <li>Tell staff where and when you found it.</li>
      </ol></div>
      <div className="note"><Icon name="lock" /><p>Please don’t post photos of it. Details only the owner knows help staff spot false claims.</p></div>
    </>
  );
}

/* ---------- Reports ---------- */
function CaseRow({ c }: { c: CaseView }) {
  return (
    <Link href={`/student/reports/${c.report.id}`} className="side-tag" data-stage={c.stage}>
      <span className="code">{tagNumber(c.report.id)}</span>
      <span className="grow"><strong className="clamp">{c.report.description}</strong><span className="small">{statusOf(c)[0]}</span></span>
      <ItemPicture category={c.report.category} size={40} />
    </Link>
  );
}
export function Reports() {
  const { data, error, reload } = useLoad(allCases);
  return (
    <>
      <div className="topbar"><h1>Your reports</h1><DemoLabel /></div>
      {error && <ErrorNote message={error.message} retry={reload} />}
      {!data && !error && <Loading />}
      {data?.length === 0 && <p>You haven’t reported anything yet.</p>}
      {data?.map((c) => <CaseRow key={c.report.id} c={c} />)}
      <Link className="btn" href="/student/report/lost">Report a lost item</Link>
    </>
  );
}

function useCase(id: string) { return useLoad(useCallback((c: RecoveryClient) => c.caseById(id), [id])); }

export function ReportDetail({ id }: { id: string }) {
  const { data: c, error, reload } = useCase(id);
  if (!c) return <><Top back="Your reports" href="/student/reports" />{error ? <ErrorNote message={error.message} retry={reload} /> : <Loading />}</>;
  const r = c.report, returned = c.stage === "returned";
  const title: Record<Stage, string> = { reported: "We’re looking for it", match: "We may have found it", review: "The desk is checking", ready: "It’s ready for you", returned: "It’s back with you" };
  return (
    <>
      <Top back="Your reports" href="/student/reports" />
      <h1>{title[c.stage]}</h1>
      <ItemTag id={r.id} name={r.description} category={r.category} stage={c.stage} torn={returned}
        detail={returned && c.returnedAt ? `Collected ${when(c.returnedAt)}` : place(c)}
        stub={returned ? undefined : <><strong style={{ fontSize: 17 }}>{statusOf(c)[0]}</strong><p className="small">{statusOf(c)[1]}</p></>} />
      {returned && <div className="stub-torn"><span className="code" style={{ fontSize: 44 }}>{tagNumber(r.id)}</span>Pass used</div>}
      {c.notice === "rejected" && <div className="note warn"><Icon name="alert" /><p>The desk couldn’t confirm this one is yours. You can ask at the desk, or check for other matches.</p></div>}
      {c.stage === "ready" && <Link className="btn" href={`/student/reports/${id}/pickup`}>Open pickup pass</Link>}
      {(c.stage === "match" || (c.stage === "reported" && !c.closed)) && <Link className="btn" href={`/student/reports/${id}/matches`}>See possible matches</Link>}
    </>
  );
}

/* ---------- Matches ---------- */
const NUMBER = ["", "One item", "Two items", "Three items"];
export function Matches({ id }: { id: string }) {
  const { data, error, reload } = useLoad(useCallback((c: RecoveryClient) => c.matches(id), [id]));
  const [none, setNone] = useState(false);
  const empty = none || data?.state === "no_match";
  return (
    <>
      <Top back={`Tag ${tagNumber(id)}`} href={`/student/reports/${id}`} />
      {error && <><h1>Matches aren’t available</h1><ErrorNote message={error.message} retry={error.code === "NOT_IMPLEMENTED" ? undefined : reload} /><p>Your report is saved and stays open.</p></>}
      {!data && !error && <Loading />}
      {empty && <><h1>No match yet</h1><p>Your report stays open. Check again when the desk has new items.</p><Link className="btn" href={`/student/reports/${id}`}>Back to your tag</Link></>}
      {data && !empty && (
        <>
          <h1>{NUMBER[data.candidates.length]} could be yours</h1>
          <p className="mute">{data.candidates[0].method === "rules_only" ? "Compared by simple rules: type, description, color, place and time." : "AI compared descriptions, place and time."}</p>
          {data.candidates.map((m) => (
            <article key={m.id} className="side-tag candidate" data-stage={m.rank === 1 ? "match" : undefined} style={{ background: "#fff" }}>
              <div className="between" style={{ alignItems: "flex-start" }}>
                <div><h2 style={{ fontSize: 19 }}>{m.description}</h2>{m.locationLabel && <p className="mute small">Found at: {m.locationLabel}</p>}</div>
                <ItemPicture category={m.category} size={56} />
              </div>
              <Reasons items={m.reasons} />
              <Link className={m.rank === 1 ? "btn" : "btn plain"} style={{ fontSize: 16, minHeight: 48 }} href={`/student/reports/${id}/claim?item=${m.id}`}>This looks like mine</Link>
            </article>
          ))}
          <button type="button" className="btn quiet" onClick={() => setNone(true)}>None of these are mine</button>
          <p className="mute small" style={{ textAlign: "center" }}>A close match is not proof. The campus desk always decides.</p>
        </>
      )}
    </>
  );
}

/* ---------- Private proof ---------- */
export function Claim({ id, item }: { id: string; item: string }) {
  const client = useRecovery();
  const router = useRouter();
  const { busy, error, run } = useAction();
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const evidence = String(new FormData(e.currentTarget).get("evidence")).trim();
    if (busy || evidence.length < 3) return;
    void run(async () => { await client.submitClaim(id, item, evidence); router.push(`/student/reports/${id}`); });
  };
  return (
    <>
      <Top back="Possible matches" href={`/student/reports/${id}/matches`} />
      <h1>What would only the owner know?</h1>
      <p className="mute">A mark, a sticker, or what’s inside. The more exact, the faster the desk can decide.</p>
      <form className="stack" onSubmit={submit}>
        <label className="field">Your proof<textarea className="input" name="evidence" rows={5} required minLength={3} maxLength={1000} /></label>
        <div className="note"><Icon name="lock" size={26} /><div><strong>Only desk staff can read this</strong><p>It isn’t shown to other students or sent to the AI.</p></div></div>
        <p className="mute small">Leave out ID numbers and passwords.</p>
        {error && <ErrorNote message={error.message} />}
        <button className="btn" disabled={busy}>{busy ? "Sending…" : "Send to the campus desk"}</button>
      </form>
    </>
  );
}

/* ---------- Pickup ---------- */
export function Pickup({ id }: { id: string }) {
  const { data: c, error, reload } = useCase(id);
  const top = <Top back={`Tag ${tagNumber(id)}`} href={`/student/reports/${id}`} />;
  if (!c) return <>{top}{error ? <ErrorNote message={error.message} retry={reload} /> : <Loading />}</>;
  if (c.stage === "returned") return <ReportDetail id={id} />;
  if (!c.pickup) {
    const [title, text] = c.notice === "expired" ? ["This pass has expired", "Ask the campus desk for a new one."]
      : c.stage === "ready" ? ["Your claim is approved", "The desk is preparing your pickup pass. It appears here when it’s ready."]
        : ["No pickup pass yet", "You get a pass once the desk approves your claim."];
    return <>{top}<h1>{title}</h1><p>{text}</p></>;
  }
  return (
    <>
      {top}
      <h1>It’s ready for you</h1>
      <ItemTag id={id} name={c.report.description} category={c.report.category} stage="ready" detail="Waiting at the campus desk"
        stub={
          <div className="row" style={{ gap: 16, alignItems: "center", paddingTop: 4 }}>
            <span className="qr"><QRCodeSVG value={c.pickup.code} size={132} level="M" fgColor="#10182e" title="Pickup code" /></span>
            <div className="small"><strong style={{ fontSize: 16 }}>Show this at the desk</strong><p>Works once, until {new Date(c.pickup.expiresAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}.</p><p style={{ marginTop: 6, overflowWrap: "anywhere" }}>{c.pickup.code}</p></div>
          </div>
        } />
      <div className="row" style={{ alignItems: "flex-start" }}><Icon name="person" size={24} /><p className="small">Bring your student ID. Staff check that it’s you before handing it over.</p></div>
    </>
  );
}

/* ---------- Activity and profile ---------- */
export function Activity() {
  const { data, error, reload } = useLoad(allCases);
  return (
    <>
      <div className="topbar"><h1>Activity</h1><DemoLabel /></div>
      {error && <ErrorNote message={error.message} retry={reload} />}
      {!data && !error && <Loading />}
      {data?.length === 0 && <p>Updates about your reports appear here.</p>}
      {data?.map((c) => (
        <Link key={c.report.id} href={nextHref(c)} className="card" style={{ textDecoration: "none" }}>
          <div className="between"><h2 className="clamp">{c.report.description}</h2><ItemPicture category={c.report.category} size={40} /></div>
          <p className="small"><strong>{statusOf(c)[0]}.</strong> {statusOf(c)[1]}</p>
          <div style={{ padding: "0 14px" }}><Progress stage={c.stage} /></div>
        </Link>
      ))}
    </>
  );
}
export function Profile() {
  const { demo } = useRecovery();
  const [reset, setReset] = useState(false);
  return (
    <>
      <div className="topbar"><h1>Profile</h1><DemoLabel /></div>
      <Link href="/student/protect" className="card between" style={{ textDecoration: "none" }}><span className="row"><Icon name="lock" /><strong>Protect your things</strong></span><Icon name="next" size={18} /></Link>
      {demo ? (
        <div className="card stack">
          <p>You’re using made-up data. It stays in this browser.</p>
          <button type="button" className="btn plain" onClick={() => { resetDemo(); setReset(true); }}>Start the demo over</button>
          {reset && <p role="status" className="small">Demo data reset.</p>}
        </div>
      ) : <form action={signOut}><button className="btn plain" style={{ width: "100%" }}>Sign out</button></form>}
    </>
  );
}
