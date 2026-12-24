"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { signOut } from "@/app/auth/session/sign-out";
import { tagNumber, type CaseView, type MatchView, type PickupPass, type RecoveryClient, type Stage } from "@/features/recovery/client";
import { resetDemo } from "@/features/recovery/demo";
import { useAction, useFormKey, useLoad, useRecovery } from "@/features/recovery/provider";
import { RecoveryRiskByCategory } from "@/types/recovery";
import { PhotoField, photoIn, preparePhoto } from "@/features/ui/photo";
import { OnceForm, SendButton } from "@/features/ui/once-form";
import { Brand, ErrorNote, Icon, ItemFields, ItemPicture, ItemTag, Loading, Progress, readItemFields, REPORT_DAYS, Reasons, TagShape, TagString, when } from "@/features/ui/parts";

const TABS = [["Home", "/student", "home"], ["Reports", "/student/reports", "list"], ["Activity", "/student/activity", "activity"], ["Profile", "/student/profile", "person"]] as const;

const onConnection = (changed: () => void) => {
  window.addEventListener("online", changed); window.addEventListener("offline", changed);
  return () => { window.removeEventListener("online", changed); window.removeEventListener("offline", changed); };
};
export function StudentShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const online = useSyncExternalStore(onConnection, () => navigator.onLine, () => true);
  // Without a connection a link would replace the app, and an open pickup pass, with the browser's error page.
  const stay = (e: MouseEvent) => { if (!navigator.onLine && (e.target as Element).closest("a")) e.preventDefault(); };
  return (
    <div className="student" onClickCapture={stay}>
      <main>{!online && <div className="note warn" role="status"><Icon name="alert" /><p>You’re offline. Other pages open again when you’re connected.</p></div>}{children}</main>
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
  reported: ["Report is open", "Look for matches when you’re ready."],
  match: ["Possible match", "Check if one of them is yours."],
  review: ["In review", "The campus desk is checking your proof."],
  ready: ["Ready for pickup", "Open your pickup pass."],
  returned: ["Returned", "It’s back with you."],
};
function statusOf(c: CaseView): [string, string] {
  if (c.closed) return ["Closed", "This report is closed."];
  if (c.notice === "rejected") return ["Claim not approved", "Your report is still open."];
  if (c.notice === "withdrawn") return ["Claim withdrawn", "Your report is still open."];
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
      <h1 style={{ fontSize: 30 }}>Lost or found something on campus?</h1>
      <div className="pair">
        <Link className="btn" href="/student/report/lost">I lost something</Link>
        <Link className="btn plain" href="/student/report/found">I found something</Link>
      </div>
      {error && <ErrorNote message={error.message} retry={reload} />}
      {!data && !error && <Loading />}
      {data && !active && <p className="mute">When you report something, its tag appears here.</p>}
      {active && (
        <section aria-label="Your recovery tag">
          <h2 style={{ marginBottom: -4 }}>Your recovery tag</h2>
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

/* ---------- Be prepared ---------- */
const PREPARED = "Be prepared before it’s lost";
const KEEP_OUT = "Never photograph passwords, bank cards, ID cards or other private papers.";
function Tips() {
  return (
    <ul className="tips">
      <li><i><Icon name="camera" size={24} /></i><span><strong>Photograph your valuables</strong>Backpack, laptop, earbuds.</span></li>
      <li><i><Icon name="eye" size={24} /></i><span><strong>Remember a unique identifying mark</strong>A scratch or sticker only you know.</span></li>
      <li><i><Icon name="phone" size={24} /></i><span><strong>Keep your evidence private</strong>Keep these reference photos on your own device.</span></li>
    </ul>
  );
}
/** Opens by itself until the student has closed it once. The server remembers that, so another device doesn't show it again and another student on this one still sees it. */
function PreparedPopup() {
  const client = useRecovery();
  const [show, setShow] = useState(false);
  const ref = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  useEffect(() => {
    let here = true;
    // Without an answer it stays away: better late than every time.
    client.tipsSeen().then((seen) => { if (here && !seen) setShow(true); }, () => {});
    return () => { here = false; };
  }, [client]);
  useEffect(() => { if (show && !ref.current?.open) ref.current?.showModal(); }, [show]);
  if (!show) return null;
  const close = () => ref.current?.close();
  return (
    // Every way out ends here: the buttons, the cross and Escape. If it can't be saved, the tips come back next time.
    <dialog ref={ref} className="cf-popup" aria-labelledby="prepared-title" onClose={() => { setShow(false); client.markTipsSeen().catch(() => {}); }}>
      <div className="tag-wrap" style={{ color: "#fff" }}>
        <TagString />
        <div className="tag" style={{ color: "var(--ink)" }} data-stage="reported">
          <span className="tag-hole" style={{ borderColor: "#b7a3ff" }} />
          <button type="button" className="close" aria-label="Close" onClick={close}><Icon name="close" size={24} /></button>
          <div className="tag-body stack" style={{ gap: 18 }}>
            <h2 id="prepared-title">{PREPARED}</h2>
            <Tips />
            <p className="row small" style={{ alignItems: "flex-start" }}><Icon name="alert" /><span>{KEEP_OUT}</span></p>
            <div className="stack" style={{ gap: 2 }}>
              <button type="button" className="btn" onClick={() => { close(); router.push("/student/protect"); }}>Show me how</button>
              <button type="button" className="btn quiet" onClick={close}>Continue to CampusFound</button>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
const EXAMPLES = [
  ["bags", "Backpack", "The front, the zippers and any patch.", "A pen stain inside the left pocket."],
  ["electronics", "Laptop, phone or earbuds", "The closed lid or case, stickers included.", "The last four characters of the serial number."],
  ["bottles", "Water bottle", "All sides, with the lid on.", "A dent near the base."],
  ["clothing", "Jacket or hoodie", "The front and the label.", "A repaired seam in the right sleeve."],
  ["wallets", "Wallet", "The outside only, closed.", "A loose stitch along the fold."],
  ["keys", "Keys", "The keyring or tag, never the keys.", "How many keys are on it."],
] as const;
export function Protect() {
  return (
    <>
      <Top back="Profile" href="/student/profile" />
      <h1>{PREPARED}</h1>
      <p className="mute">Two minutes now can help you get a lost item back later.</p>
      <section className="card stack" aria-labelledby="examples">
        <h2 id="examples">What to photograph, and what to remember</h2>
        <ul className="examples">
          {EXAMPLES.map(([category, name, photo, mark]) => (
            <li key={name}><ItemPicture category={category} size={44} /><div><h3>{name}</h3><p><strong>Photograph:</strong> {photo}</p><p><strong>Remember:</strong> {mark}</p></div></li>
          ))}
        </ul>
      </section>
      <section className="note warn" aria-labelledby="keep-out"><Icon name="alert" /><div className="stack" style={{ gap: 6 }}>
        <h2 id="keep-out">Never photograph</h2>
        <ul className="dots"><li>Passwords, PINs or recovery codes</li><li>Bank cards</li><li>Your student ID, passport or other ID</li><li>Medical, financial or other confidential papers</li><li>The cut of a key</li></ul>
      </div></section>
      <section className="card stack" aria-labelledby="later">
        <h2 id="later">If you lose something</h2>
        <ol className="stack numbered" style={{ gap: 10 }}>
          <li>Report it with its brand, color and any part that stands out, like an orange zipper.</li>
          <li>Leave out the mark only you know. We ask for it when you claim the item, and only desk staff see it.</li>
          <li>Use your own photos to describe it correctly.</li>
        </ol>
      </section>
      <div className="note"><Icon name="lock" /><p>Keep these photos on your own device. CampusFound doesn’t store them.</p></div>
    </>
  );
}

/* ---------- Report ---------- */
export function ReportLost() {
  const client = useRecovery();
  const router = useRouter();
  const { data: locations, error: noPlaces } = useLoad(useCallback((c: RecoveryClient) => c.locations(), []));
  const { busy, error, run } = useAction(), form = useFormKey();
  const [invalid, setInvalid] = useState("");
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    let input: ReturnType<typeof readItemFields>;
    try { input = readItemFields(new FormData(e.currentTarget), REPORT_DAYS); setInvalid(""); } catch (err) { setInvalid((err as Error).message); return; }
    void run(async () => { const r = await client.createReport(input, form.current()); form.saved(); router.push(`/student/reports/${r.id}`); });
  };
  return (
    <>
      <Top back="Report a lost item" href="/student" />
      <h1>Fill in your tag</h1>
      <form onSubmit={submit} className="stack">
        <TagShape><div className="stack line">
          <ItemFields locations={locations ?? []} whatLabel="What is it?" whereLabel="Where did you last have it?" whenLabel="When did you last have it?" />
          {noPlaces && <p className="small" role="status">The list of places didn’t load. You can still send your report without one.</p>}
        </div></TagShape>
        <p className="mute small">Leave out ID numbers and passwords.</p>
        {(invalid || error) && <ErrorNote message={invalid || error!.message} />}
        <button className="btn" disabled={busy}>{busy ? "Creating your tag…" : "Create my tag"}</button>
      </form>
    </>
  );
}
export function ReportFound() {
  const { data: desks, error, reload } = useLoad(useCallback((c: RecoveryClient) => c.desks(), []));
  return (
    <>
      <Top back="Home" href="/student" />
      <div className="stack" style={{ gap: 6 }}><h1>Take it to the campus desk</h1><p className="mute">Staff there keep it safe and find the owner.</p></div>
      <section className="card stack" aria-labelledby="where">
        <h2 id="where">Where to take it</h2>
        {desks?.length ? <ul className="places">{desks.map((d) => <li key={d.id}><i><Icon name="pin" /></i>{d.name}</li>)}</ul>
          : desks ? <p>No desk is listed for your campus yet. Ask campus staff where to hand it in.</p>
          : error ? <ErrorNote message="The list of desks didn’t load. You can also ask campus staff where to hand it in." retry={reload} /> : <Loading />}
      </section>
      <section className="card stack" aria-labelledby="how">
        <h2 id="how">What to do</h2>
        <ol className="steps">
          <li>Keep the item as you found it.</li>
          <li>Bring it to a campus desk.</li>
          <li>Tell staff where and when you found it. They don’t need your name.</li>
        </ol>
      </section>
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

/** A search can't run again once a report has a claim, so the way on is a new report. */
const NewReport = () => <Link className="btn" href="/student/report/lost">Start a new report</Link>;
export function ReportDetail({ id }: { id: string }) {
  const client = useRecovery();
  const { data: c, error, reload } = useCase(id);
  const { busy, error: failed, run } = useAction();
  if (!c) return <><Top back="Your reports" href="/student/reports" />{error ? <ErrorNote message={error.message} retry={reload} /> : <Loading />}</>;
  const r = c.report, returned = c.stage === "returned";
  const title: Record<Stage, string> = { reported: "Your report is open", match: "We may have found it", review: "The desk is checking", ready: "It’s ready for you", returned: "It’s back with you" };
  const act = (question: string, action: () => Promise<void>) => { if (!busy && window.confirm(question)) void run(action); };
  return (
    <>
      <Top back="Your reports" href="/student/reports" />
      <h1>{c.closed ? "This report is closed" : title[c.stage]}</h1>
      <ItemTag id={r.id} name={r.description} category={r.category} stage={c.stage} torn={returned}
        detail={returned && c.returnedAt ? `Collected ${when(c.returnedAt)}` : place(c)}
        stub={returned ? undefined : <><strong style={{ fontSize: 17 }}>{statusOf(c)[0]}</strong><p className="small">{statusOf(c)[1]}</p></>} />
      {returned && <div className="stub-torn"><span className="code" style={{ fontSize: 44 }}>{tagNumber(r.id)}</span>Pass used</div>}
      {c.notice === "rejected" && <div className="note warn"><Icon name="alert" /><p>The desk didn’t approve this claim. If you think that’s a mistake, ask at the desk: staff can reopen it.</p></div>}
      {c.stage === "ready" && <Link className="btn" href={`/student/reports/${id}/pickup`}>Open pickup pass</Link>}
      {(c.stage === "match" || (c.stage === "reported" && !c.closed && c.canSearch)) && <Link className="btn" href={`/student/reports/${id}/matches`}>{c.stage === "match" ? "See possible matches" : "Find possible matches"}</Link>}
      {c.stage === "reported" && !c.closed && !c.canSearch && <><p>There are no other matches on this report. To search again, start a new one.</p><NewReport /></>}
      {failed && <ErrorNote message={failed.message} />}
      {r.status === "claim_pending" && c.stage === "review" && <button type="button" className="btn quiet" disabled={busy} onClick={() => act("Withdraw this claim? The desk stops checking it. Your report stays open.", () => client.withdraw(id))}>Withdraw this claim</button>}
      {r.status === "open" && <button type="button" className="btn quiet" disabled={busy} onClick={() => act("Close this report? You can’t open it again.", () => client.closeReport(id))}>Close this report</button>}
    </>
  );
}

/* ---------- Matches ---------- */
const NUMBER = ["", "One item", "Two items", "Three items"];
export function Matches({ id, photos = false }: { id: string; photos?: boolean }) {
  const client = useRecovery();
  const saved = useLoad(useCallback((c: RecoveryClient) => c.matches(id), [id]));
  const [found, setFound] = useState<MatchView | null>(null);
  const [sentPhoto, setSentPhoto] = useState(false);
  const { busy, error: failed, run } = useAction();
  const data = found ?? saved.data, error = found ? undefined : saved.error;
  const search = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const photo = photoIn(new FormData(e.currentTarget));
    void run(async () => {
      const view = await client.runMatches(id, photo ? await preparePhoto(photo) : undefined);
      setSentPhoto(!!photo); setFound(view);
    });
  };
  /** The server keeps the answer, so the list is read again instead of changed here. */
  const answer = (save: () => Promise<void>) => { if (!busy) void run(async () => { await save(); setFound(await client.matches(id)); }); };
  const claimed = data?.claimedBefore ?? [], waiting = claimed.find((c) => c.status !== "rejected") ?? claimed[0];
  return (
    <>
      <Top back={`Tag ${tagNumber(id)}`} href={`/student/reports/${id}`} />
      {error && data && <ErrorNote message={error.message} retry={saved.reload} />}
      {error && !data && <><h1>Matches aren’t available</h1><ErrorNote message={error.message} retry={saved.reload} /><p>Your report is saved and stays open.</p></>}
      {!data && !error && <Loading />}
      {data?.state === "not_run" && <><h1>Look for your item</h1><p>We compare your report with the items at the campus desks. This is a suggestion only: staff always decide.</p></>}
      {data?.state === "no_match" && (
        !data.canRun ? <><h1>No other matches on this report</h1><p>A report with a claim can’t be searched again. Start a new one to look at what the desk has now.</p><NewReport /></>
          : waiting ? <><h1>You’ve already claimed this item</h1>
            {waiting.status === "rejected" ? <p>This report matches an item you claimed before, and that claim wasn’t approved. You can’t claim it again here. If it’s yours, go to the campus desk with your ID and ask them to reopen the claim on tag {tagNumber(waiting.reportId)}.</p>
              : <p>This report matches an item you already claimed on tag {tagNumber(waiting.reportId)}. Follow that claim there.</p>}
            <Link className="btn plain" href={`/student/reports/${waiting.reportId}`}>Open tag {tagNumber(waiting.reportId)}</Link></>
          : data.dismissed ? <><h1>No match yet</h1><p>You ruled out what we found before. Your report stays open. Try again when the desk has new items.</p></>
          : <><h1>No match yet</h1><p>Your report stays open. Try again when the desk has new items.</p>
            <p className="mute small">A brand, material or special mark in your report makes a match more likely.</p></>
      )}
      {data?.state === "matched" && (
        <>
          <h1>{NUMBER[data.candidates.length]} could be yours</h1>
          <p className="mute">{data.candidates[0].method === "rules_only" ? "Compared by simple rules: type, description, color, place and time." : data.candidates[0].method === "multimodal" ? "AI compared descriptions and photos." : sentPhoto ? "AI compared descriptions. Not every item here has a desk photo to compare with yours." : "AI compared descriptions."}</p>
          {data.candidates.map((m) => (
            <article key={m.id} className="side-tag candidate" data-stage={m.rank === 1 ? "match" : undefined} style={{ background: "#fff" }}>
              <div className="between" style={{ alignItems: "flex-start" }}>
                <div><h2 style={{ fontSize: 19 }}>{m.description}</h2>{m.locationLabel && <p className="mute small">Found at: {m.locationLabel}</p>}</div>
                <ItemPicture category={m.category} size={56} />
              </div>
              <Reasons items={m.reasons} />
              <Link className={m.rank === 1 ? "btn" : "btn plain"} style={{ fontSize: 16, minHeight: 48 }} href={`/student/reports/${id}/claim?item=${m.id}`}>This looks like mine</Link>
              {data.candidates.length > 1 && <button type="button" className="btn quiet" disabled={busy} aria-label={`Not mine: ${m.description}`} onClick={() => answer(() => client.dismiss(id, [m.id]))}>Not mine</button>}
            </article>
          ))}
          <button type="button" className="btn quiet" disabled={busy} onClick={() => answer(() => client.dismiss(id, data.candidates.map((m) => m.id)))}>None of these are mine</button>
          <p className="mute small" style={{ textAlign: "center" }}>A close match is not proof. The campus desk always decides.</p>
        </>
      )}
      {data?.state === "matched" && waiting && <p className="mute small">Another item that matches is already claimed on <Link href={`/student/reports/${waiting.reportId}`}>tag {tagNumber(waiting.reportId)}</Link>.</p>}
      {failed && <ErrorNote message={failed.message} />}
      {data?.canRun && data.state !== "matched" && (
        <form className="stack" onSubmit={search}>
          {photos && !client.demo && <PhotoField label="Photo of your item">Optional. We send it to an AI service to compare with the desk’s photos. CampusFound doesn’t keep it. Leave out faces, ID cards, bank cards and the cut of a key.</PhotoField>}
          <button className="btn" disabled={busy}>{busy ? "Looking…" : data.state === "not_run" ? "Find possible matches" : "Search again"}</button>
        </form>
      )}
      {data?.canRun && data.dismissed > 0 && <button type="button" className="btn quiet" disabled={busy} onClick={() => answer(() => client.restoreDismissed(id))}>Bring back {data.dismissed === 1 ? "the item" : `the ${data.dismissed} items`} you ruled out</button>}
      {data?.state === "no_match" && <Link className="btn quiet" href={`/student/reports/${id}`}>Back to your tag</Link>}
    </>
  );
}

/* ---------- Private proof ---------- */
export function Claim({ id, item }: { id: string; item: string }) {
  const client = useRecovery();
  const router = useRouter();
  const { busy, error, run } = useAction();
  const [short, setShort] = useState(""), formKey = useFormKey();
  const saved = useLoad(useCallback((c: RecoveryClient) => c.matches(id), [id]));
  // Kept from the first load, so a refused claim doesn't take the form and its text away.
  const [match, setMatch] = useState<MatchView["candidates"][number] | null>(null);
  const loaded = saved.data?.candidates.find((m) => m.id === item);
  if (loaded && !match) setMatch(loaded);
  const top = <Top back="Possible matches" href={`/student/reports/${id}/matches`} />;
  if (!match) {
    return <>{top}{saved.error ? <ErrorNote message={saved.error.message} retry={saved.reload} /> : saved.data ? <><h1>This match isn’t available anymore</h1><p>Look at your matches again to choose an item.</p></> : <Loading />}</>;
  }
  const risk = RecoveryRiskByCategory[match.category];
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const details = text("details"), context = text("context"), provenance = text("provenance");
    if (details.length < 8 || (risk !== "low" && context.length < 10) || (risk === "high" && provenance.length < 15)) { setShort("Write a little more in each box, so staff can check it."); return; }
    setShort("");
    void run(async () => {
      await client.submitClaim(id, item, { details, ...(risk !== "low" && { context }), ...(risk === "high" && { provenance }) }, formKey.current());
      formKey.saved();
      router.push(`/student/reports/${id}`);
    });
  };
  return (
    <>
      {top}
      <h1>What would only the owner know?</h1>
      <p className="mute">You’re claiming: <strong>{match.description}</strong>. The more exact you are, the faster the desk can decide.</p>
      <form className="stack" onSubmit={submit}>
        <label className="field">Something only you know about it<small>A mark, a sticker, or what’s inside</small><textarea className="input" name="details" rows={3} required minLength={8} maxLength={1000} /></label>
        {risk !== "low" && <label className="field">Where and when you last had it<small>Be as exact as you can</small><textarea className="input" name="context" rows={2} required minLength={10} maxLength={1000} /></label>}
        {risk === "high" && <label className="field">How you can show it’s yours<small>Describe it, for example a receipt or an old photo. Bring it when you collect.</small><textarea className="input" name="provenance" rows={2} required minLength={15} maxLength={1000} /></label>}
        <div className="note"><Icon name="lock" size={26} /><div><strong>Only desk staff can read this</strong><p>It isn’t shown to other students or sent to the AI.</p></div></div>
        <p className="mute small">Leave out ID numbers, card numbers and passwords.{risk === "high" && " Two staff members check claims for items like this."}</p>
        {(short || error) && <ErrorNote message={short || error!.message} />}
        <button className="btn" disabled={busy}>{busy ? "Sending…" : "Send to the campus desk"}</button>
      </form>
    </>
  );
}

/* ---------- Pickup ---------- */
/** On a small phone the code would start below the screen. */
const showPass = (code: HTMLElement | null) => code?.scrollIntoView({ block: "center" });
export function Pickup({ id }: { id: string }) {
  const client = useRecovery();
  const { data: c, error, reload } = useCase(id);
  const { busy, error: failed, run } = useAction();
  // The code lives only here. Leaving the page forgets it, and a new pass replaces it.
  const [pass, setPass] = useState<PickupPass | null>(null);
  const [left, setLeft] = useState(0);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!pass) return;
    const tick = () => {
      const seconds = Math.ceil((Date.parse(pass.expiresAt) - Date.now()) / 1000);
      setLeft(Math.max(0, seconds));
      if (seconds <= 0) { setPass(null); setExpired(true); }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [pass]);
  // Notices the handover, so the student sees it's done.
  useEffect(() => { if (!pass) return; const timer = setInterval(reload, 5000); return () => clearInterval(timer); }, [pass, reload]);
  const top = <Top back={`Tag ${tagNumber(id)}`} href={`/student/reports/${id}`} />;
  if (!c && !pass) return <>{top}{error ? <ErrorNote message={error.message} retry={reload} /> : <Loading />}</>;
  if (c?.stage === "returned") return <ReportDetail id={id} />;
  if (c && c.stage !== "ready") return <>{top}<h1>No pickup pass yet</h1><p>You can make a pass once the desk approves your claim.</p></>;
  const create = () => { if (!busy) void run(async () => { const next = await client.createPass(id); setExpired(false); setPass(next); }); };
  if (!pass) {
    return (
      <>
        {top}
        <h1>{expired ? "This pass has expired" : "Your claim is approved"}</h1>
        <p>Go to the campus desk first, then make your pass there. It works once and lasts 10 minutes.</p>
        {failed && <ErrorNote message={failed.message} />}
        <button type="button" className="btn" disabled={busy} onClick={create}>{busy ? "Making your pass…" : expired ? "Make a new pass" : "Make my pickup pass"}</button>
        <div className="row" style={{ alignItems: "flex-start" }}><Icon name="person" size={24} /><p className="small">Bring your student ID. Staff check that it’s you before handing it over.</p></div>
      </>
    );
  }
  return (
    <>
      {top}
      <h1>It’s ready for you</h1>
      <ItemTag id={id} name={c?.report.description ?? "Your item"} category={c?.report.category ?? "other"} stage="ready" detail="Waiting at the campus desk"
        stub={
          <div className="stack" style={{ gap: 12, paddingTop: 4 }}>
            <div className="pass">
              <span className="qr" ref={showPass}><QRCodeSVG value={pass.code} size={208} level="M" fgColor="#10172d" title="Pickup code" /></span>
              <div className="small"><strong style={{ fontSize: 16 }}>Show this at the desk</strong><p>Works once. <strong>{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</strong> left</p></div>
            </div>
            <details className="small"><summary>Staff can’t scan it?</summary><p className="pass-code">{pass.code.match(/.{4}/g)!.join(" ")}</p></details>
          </div>
        } />
      {failed && <ErrorNote message={failed.message} />}
      <button type="button" className="btn quiet" disabled={busy} onClick={create}>Make a new pass</button>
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
      <Link href="/student/protect" className="card between" style={{ textDecoration: "none" }}><span className="row"><Icon name="lock" /><strong>{PREPARED}</strong></span><Icon name="next" size={18} /></Link>
      {demo ? (
        <div className="card stack">
          <p>You’re using made-up data. It stays in this browser.</p>
          <button type="button" className="btn plain" onClick={() => { resetDemo(); setReset(true); }}>Start the demo over</button>
          {reset && <p role="status" className="small">Demo data reset.</p>}
        </div>
      ) : <OnceForm action={signOut}><SendButton busy="Signing out…" className="btn plain" style={{ width: "100%" }}>Sign out</SendButton></OnceForm>}
    </>
  );
}
