"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { signOut } from "@/app/auth/session/sign-out";
import { tagNumber, type ClaimListItem, type ClaimState, type RecoveryClient, type Stage } from "@/features/recovery/client";
import { resetDemo } from "@/features/recovery/demo";
import { useAction, useLoad, useRecovery } from "@/features/recovery/provider";
import type { InventorySummary } from "@/types/contracts";
import { Brand, CATEGORY_LABEL, ErrorNote, Icon, ItemFields, ItemPicture, Loading, Progress, readItemFields, Reasons, waited, when } from "@/features/ui/parts";

const allClaims = (c: RecoveryClient) => c.claims();
const allItems = (c: RecoveryClient) => c.inventory();
const allHistory = (c: RecoveryClient) => c.history();
const allLocations = (c: RecoveryClient) => c.locations();
const allSuggestions = (c: RecoveryClient) => c.suggestions();
const allAnalytics = (c: RecoveryClient) => c.analytics();

/* Display choices, kept in this browser only. */
interface Prefs { large: boolean; contrast: boolean; clock24: boolean; confirmReject: boolean }
const PREFS = "cf-staff-prefs", PREFS_EVENT = "cf-staff-prefs-change";
const DEFAULT_PREFS: Prefs = { large: false, contrast: false, clock24: false, confirmReject: true };
let cached: [string | null, Prefs] = [null, DEFAULT_PREFS];
const readPrefs = (): Prefs => {
  let raw: string | null = null;
  try { raw = localStorage.getItem(PREFS); } catch { /* No storage: defaults. */ }
  if (raw !== cached[0]) { try { cached = [raw, { ...DEFAULT_PREFS, ...(raw ? JSON.parse(raw) as Partial<Prefs> : {}) }]; } catch { cached = [raw, DEFAULT_PREFS]; } }
  return cached[1];
};
const watchPrefs = (cb: () => void) => { window.addEventListener(PREFS_EVENT, cb); window.addEventListener("storage", cb); return () => { window.removeEventListener(PREFS_EVENT, cb); window.removeEventListener("storage", cb); }; };
const usePrefs = () => useSyncExternalStore(watchPrefs, readPrefs, () => DEFAULT_PREFS);
function savePrefs(next: Prefs) { try { localStorage.setItem(PREFS, JSON.stringify(next)); } catch { return; } window.dispatchEvent(new Event(PREFS_EVENT)); }
function useWhen() { const { clock24 } = usePrefs(); return useCallback((iso: string) => when(iso, clock24), [clock24]); }

const STAGE: Record<ClaimState, Stage> = { submitted: "review", approved: "ready", returned: "returned", rejected: "match", withdrawn: "match" };

const LINKS = [["Dashboard", "/staff"], ["Analytics", "/staff/analytics"], ["Found items", "/staff/items"], ["AI matches", "/staff/matches"], ["Claims", "/staff/claims"], ["Handover", "/staff/handover"], ["History", "/staff/history"], ["Settings", "/staff/settings"]] as const;
export function StaffShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { demo } = useRecovery();
  const { data } = useLoad(allClaims);
  const prefs = usePrefs();
  const open = data?.filter((c) => c.status === "submitted").length;
  return (
    <div className={["staff", prefs.large && "large", prefs.contrast && "contrast"].filter(Boolean).join(" ")}>
      <nav aria-label="Staff">
        <Brand href="/staff" />
        {LINKS.map(([label, href]) => {
          const on = href === "/staff" ? path === href : path.startsWith(href);
          return <Link key={href} href={href} aria-current={on ? "page" : undefined}>{label}{label === "Claims" && !!open && <span>{open}</span>}</Link>;
        })}
        {demo && <span className="demo">Demo data</span>}
      </nav>
      <main>{children}</main>
    </div>
  );
}

/* ---------- Dashboard ---------- */
function median(values: number[]): number | null {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b), m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
const hoursBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 3_600_000;
function span(hours: number | null) {
  if (hours === null) return "–";
  return hours < 48 ? `${Math.max(1, Math.round(hours))} h` : `${Math.round(hours / 24)} days`;
}
/** A row of key facts at the top of a page. */
function Facts({ items }: { items: [string | number | undefined, string][] }) {
  return <dl className="facts">{items.map(([n, label]) => <div key={label} className="card"><dd className="code">{n ?? "–"}</dd><dt>{label}</dt></div>)}</dl>;
}
function Bars({ rows }: { rows: { name: string; n: number }[] }) {
  return <ul className="bars">{rows.map((r) => <li key={r.name}><span>{r.name}</span><i style={{ width: `${(r.n / rows[0].n) * 100}%` }} /><span>{r.n}</span></li>)}</ul>;
}
function Mini({ href, title, meta, tag, warn }: { href: string; title: string; meta: string; tag?: string; warn?: boolean }) {
  return (
    <li><Link href={href} className="mini">
      {tag && <span className="code">{tag}</span>}
      {warn && <Icon name="people" size={20} />}
      <span className="grow"><strong className="clamp">{title}</strong><span className="mute small">{meta}</span></span>
      <Icon name="next" size={18} />
    </Link></li>
  );
}
function Panel({ title, href, more, children }: { title: string; href: string; more: string; children: ReactNode }) {
  return <section className="card panel"><div className="between"><h2>{title}</h2><Link href={href} className="small" style={{ fontWeight: 650 }}>{more}</Link></div>{children}</section>;
}
export function Dashboard() {
  const when = useWhen();
  const claims = useLoad(allClaims), items = useLoad(allItems), stats = useLoad(allAnalytics);
  const { data: matches } = useLoad(allSuggestions), { data: history } = useLoad(allHistory), { data: locations } = useLoad(allLocations);
  const open = claims.data?.filter((c) => c.status === "submitted") ?? [];
  const ready = claims.data?.filter((c) => c.status === "approved") ?? [];
  const inReview = new Set(open.map((c) => c.item.id));
  const count = (f: (i: InventorySummary) => boolean) => items.data?.filter(f).length;
  const today = new Date().toDateString();
  const stops: [string, number | undefined, string][] = [
    ["At the desk", count((i) => i.status === "available" && !inReview.has(i.id)), "#fff"],
    ["In review", claims.data && count((i) => i.status === "available" && inReview.has(i.id)), "var(--lilac)"],
    ["Ready for pickup", count((i) => i.status === "reserved"), "var(--gold)"],
    ["Returned", count((i) => i.status === "returned"), "var(--mint)"],
  ];
  const tiles: [string, string, string][] = [
    [claims.data ? String(open.length) : "–", "Claims to review", "/staff/claims"],
    [claims.data ? String(ready.length) : "–", "Ready for pickup", "/staff/handover"],
    [String(count((i) => new Date(i.created_at).toDateString() === today) ?? "–"), "Handed in today", "/staff/items"],
    [stats.data ? span(stats.data.returns && median(stats.data.returns.map((r) => hoursBetween(r.loggedAt, r.returnedAt)))) : "–", "Median time to pickup", "/staff/analytics"],
  ];
  const twice = [...new Map(open.filter((c) => c.competing > 0).map((c) => [c.item.id, c])).values()];
  const attention = [
    ...twice.map((c) => ({ id: c.id, title: c.item.description, meta: `${c.competing + 1} people claim this item`, warn: true })),
    ...open.filter((c) => !c.competing).slice(0, 3 - Math.min(3, twice.length)).map((c) => ({ id: c.id, title: c.item.description, meta: waited(c.submittedAt), warn: false })),
  ].slice(0, 3);
  const withMatch = matches?.filter((m) => m.candidates.length) ?? [];
  const places = (locations ?? []).map((l) => ({ name: l.name, n: count((i) => i.location_id === l.id) ?? 0 })).filter((x) => x.n).sort((x, y) => y.n - x.n).slice(0, 4);
  return (
    <>
      <div className="between" style={{ flexWrap: "wrap" }}>
        <div><h1>Campus desk</h1><p className="mute">{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</p></div>
        <div className="row" style={{ flexWrap: "wrap" }}><Link className="btn plain" href="/staff/handover">Hand over an item</Link><Link className="btn" href="/staff/items/new">Add a found item</Link></div>
      </div>
      {(items.error || claims.error) && <ErrorNote message={claims.error?.code === "NOT_IMPLEMENTED" ? "Claims and matching aren’t connected to the campus system yet." : (items.error ?? claims.error)!.message} />}
      <div className="tiles">{tiles.map(([n, label, href]) => <Link key={label} href={href} className="card tile"><span className="code">{n}</span>{label}<span className="view">View details<Icon name="next" size={16} /></span></Link>)}</div>
      <section className="card">
        <h2>Where items are now</h2>
        <ol className="stops">{stops.map(([label, n, dot]) => <li key={label} style={{ "--dot": dot } as CSSProperties}><span className="code">{n ?? "–"}</span>{label}</li>)}</ol>
      </section>
      <div className="three">
        <Panel title="Needs attention" href="/staff/claims" more="All claims">
          {claims.data && !attention.length && <p className="mute">Nothing is waiting.</p>}
          <ul className="minis">{attention.map((x) => <Mini key={x.id} href={`/staff/claims/${x.id}`} title={x.title} meta={x.meta} warn={x.warn} />)}</ul>
        </Panel>
        <Panel title="Possible matches" href="/staff/matches" more="AI matches">
          {matches && !withMatch.length && <p className="mute">No new matches.</p>}
          <ul className="minis">{withMatch.slice(0, 3).map((m) => <Mini key={m.report.id} href="/staff/matches" tag={tagNumber(m.report.id)} title={m.report.description} meta={`May match: ${m.candidates[0].description}`} />)}</ul>
        </Panel>
        <Panel title="Waiting for pickup" href="/staff/handover" more="Handover">
          {claims.data && !ready.length && <p className="mute">Nobody is due to collect.</p>}
          <ul className="minis">{ready.slice(0, 3).map((c) => <Mini key={c.id} href={`/staff/claims/${c.id}`} tag={tagNumber(c.reportId)} title={c.item.description} meta="Pass created" />)}</ul>
        </Panel>
      </div>
      <div className="three">
        <Panel title="Newest found items" href="/staff/items" more="Found items">
          <ul className="minis">{items.data?.slice(0, 4).map((i) => <li key={i.id} className="mini"><ItemPicture category={i.category} size={30} /><span className="grow"><strong className="clamp">{i.description}</strong><span className="mute small">{when(i.created_at)}</span></span></li>)}</ul>
        </Panel>
        <Panel title="Latest activity" href="/staff/history" more="History">
          <ul className="minis">{history?.slice(0, 4).map((e) => <li key={e.id} className="mini"><span className="grow"><strong>{e.text}</strong><span className="mute small clamp">{e.itemName}, {when(e.at)}</span></span></li>)}</ul>
        </Panel>
        <Panel title="Where things are found" href="/staff/analytics" more="Analytics">
          {places.length > 0 ? <Bars rows={places} /> : <p className="mute">No places recorded yet.</p>}
        </Panel>
      </div>
    </>
  );
}

/* ---------- Found items ---------- */
export function Items() {
  const when = useWhen();
  const { data, error, reload } = useLoad(allItems);
  const { data: locations } = useLoad(allLocations);
  const [query, setQuery] = useState("");
  const shown = data?.filter((i) => `${i.description} ${i.color ?? ""} ${CATEGORY_LABEL[i.category]}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <div className="between" style={{ flexWrap: "wrap" }}><h1>Found items</h1><Link className="btn" href="/staff/items/new">Add a found item</Link></div>
      {data && <Facts items={[[data.filter((i) => new Date(i.created_at).toDateString() === new Date().toDateString()).length, "Handed in today"], [data.filter((i) => i.status === "available").length, "At the desk"], [data.filter((i) => i.status === "reserved").length, "Reserved for pickup"], [data.filter((i) => i.status === "returned").length, "Returned"]]} />}
      <label className="field" style={{ maxWidth: 420 }}>Search<input className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      {error && <ErrorNote message={error.message} retry={reload} />}
      {!data && !error && <Loading />}
      {shown?.length === 0 && <p>{query ? "Nothing matches your search." : "No items yet. Add the first one when someone hands something in."}</p>}
      {!!shown?.length && (
        <ul className="list">
          {shown.map((i) => (
            <li key={i.id}>
              <ItemPicture category={i.category} size={40} />
              <div className="grow"><strong>{i.description}</strong><p className="mute small">{[locations?.find((l) => l.id === i.location_id)?.name, when(i.occurred_at)].filter(Boolean).join(", ")}</p></div>
              <span className="status" data-s={i.status}>{{ unverified: "Needs checking", available: "At the desk", reserved: "Reserved", returned: "Returned" }[i.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
export function NewItem() {
  const client = useRecovery();
  const router = useRouter();
  const { data: locations } = useLoad(allLocations);
  const { busy, error, run } = useAction();
  const [invalid, setInvalid] = useState("");
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    let fields: ReturnType<typeof readItemFields>;
    try { fields = readItemFields(form); setInvalid(""); } catch (err) { setInvalid((err as Error).message); return; }
    const custodyNote = String(form.get("custodyNote")).trim() || null;
    void run(async () => { await client.registerFound({ ...fields, privateEvidence: String(form.get("privateEvidence")).trim(), custodyNote }); router.push("/staff/items"); });
  };
  return (
    <>
      <h1>Add a found item</h1>
      <form className="stack form" onSubmit={submit}>
        <section className="card stack">
          <div><h2>What students may see</h2><p className="mute small">Keep it general. Leave out anything only the owner would know.</p></div>
          <ItemFields locations={locations ?? []} whatLabel="What is it?" whereLabel="Where was it found?" whenLabel="When was it found?" />
        </section>
        <section className="card stack" style={{ background: "var(--lilac)" }}>
          <div className="row" style={{ alignItems: "flex-start" }}><Icon name="lock" size={24} /><div><h2>Only for desk staff</h2><p className="small">You compare this with the student’s proof later. Students and the AI never see it.</p></div></div>
          <label className="field">Hidden detail<textarea className="input" name="privateEvidence" rows={3} required minLength={3} maxLength={1000} placeholder="Blue ink stain inside the front pocket" /></label>
          <label className="field">Where it’s kept<input className="input" name="custodyNote" maxLength={500} placeholder="Shelf B4" autoComplete="off" /></label>
        </section>
        <label className="check"><input type="checkbox" required />I have this item here at the desk.</label>
        {(invalid || error) && <ErrorNote message={invalid || error!.message} />}
        <div className="row"><button className="btn" disabled={busy}>{busy ? "Adding…" : "Add item"}</button><Link className="btn quiet" href="/staff/items">Cancel</Link></div>
      </form>
    </>
  );
}

/* ---------- AI matches ---------- */
export function Suggestions() {
  const when = useWhen();
  const { data, error, reload } = useLoad(allSuggestions);
  const rules = data?.some((s) => s.candidates.some((c) => c.method === "rules_only"));
  return (
    <>
      <div><h1>AI matches</h1><p className="mute" style={{ marginTop: 6 }}>Open reports and found items that may belong together. These are suggestions: the student sends proof, then you decide.</p></div>
      {rules && <div className="note"><Icon name="alert" /><p>These matches come from simple rules (type, description, color, place and time), not from the AI.</p></div>}
      {error && <ErrorNote message={error.code === "NOT_IMPLEMENTED" ? "Matching isn’t connected to the campus system yet." : error.message} retry={error.code === "NOT_IMPLEMENTED" ? undefined : reload} />}
      {!data && !error && <Loading />}
      {data?.length === 0 && <p>No open reports are waiting for a match.</p>}
      {data?.map((s) => (
        <section key={s.report.id} className="pairing" aria-label={s.report.description}>
          <div className="side-tag" data-stage={s.candidates.length ? "match" : "reported"}>
            <span className="code">{tagNumber(s.report.id)}</span>
            <span className="grow"><span className="small">Lost</span><br /><strong>{s.report.description}</strong><br /><span className="small">{[s.locationName, when(s.report.occurred_at)].filter(Boolean).join(", ")}</span></span>
            <ItemPicture category={s.report.category} size={48} />
          </div>
          {s.candidates.length === 0 && <div className="card"><strong>No match yet</strong><p className="mute small">The report stays open.</p></div>}
          <div className="stack" style={{ gap: 12 }}>
            {s.candidates.map((c) => (
              <div key={c.id} className="card row" style={{ alignItems: "flex-start", gap: 20, flexWrap: "wrap" }}>
                <div className="grow" style={{ flexBasis: 200 }}><span className="small">Found</span><br /><strong>{c.description}</strong>{c.locationLabel && <p className="mute small">{c.locationLabel}</p>}</div>
                <Reasons items={c.reasons} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

/* ---------- Claims ---------- */
function QueueRow({ c }: { c: ClaimListItem }) {
  const href = `/staff/claims/${c.id}`;
  const sub = c.status === "submitted" ? (c.competing ? `${c.competing + 1} claims for this item` : waited(c.submittedAt)) : c.status === "approved" ? "Waiting for pickup" : c.status === "returned" ? "Returned" : "Rejected";
  return (
    <Link href={href} className="side-tag" data-stage={c.status === "approved" ? "ready" : undefined} aria-current={usePathname() === href ? "page" : undefined}>
      <span className="code">{tagNumber(c.reportId)}</span>
      <span className="grow"><strong className="clamp">{c.item.description}</strong><span className="small">{sub}</span></span>
      <ItemPicture category={c.item.category} size={40} />
    </Link>
  );
}
export function ClaimsLayout({ children }: { children: ReactNode }) {
  const { data, error, reload } = useLoad(allClaims);
  const open = data?.filter((c) => c.status === "submitted") ?? [], ready = data?.filter((c) => c.status === "approved") ?? [];
  const oldest = open.reduce<string | null>((o, c) => !o || c.submittedAt < o ? c.submittedAt : o, null);
  return (
    <>
    <h1>{data ? `${open.length} ${open.length === 1 ? "claim" : "claims"} to review` : "Claims"}</h1>
    {data && <Facts items={[[open.length, "Waiting for a decision"], [oldest ? waited(oldest).replace("Waiting ", "") : "–", "Longest wait"], [new Set(open.filter((c) => c.competing).map((c) => c.item.id)).size, "Items claimed by two or more"], [ready.length, "Ready for pickup"]]} />}
    <div className="review">
      <section className="queue" aria-label="Claims">
        {error && <ErrorNote message={error.message} retry={error.code === "NOT_IMPLEMENTED" ? undefined : reload} />}
        {!data && !error && <Loading />}
        {open.map((c) => <QueueRow key={c.id} c={c} />)}
        {ready.length > 0 && <h2 style={{ marginTop: 12 }}>Waiting for pickup</h2>}
        {ready.map((c) => <QueueRow key={c.id} c={c} />)}
      </section>
      <div className="stack" style={{ gap: 20 }}>{children}</div>
    </div>
    </>
  );
}
export function ClaimReview({ id }: { id: string }) {
  const when = useWhen();
  const client = useRecovery();
  const { data: c, error, reload } = useLoad(useCallback((x: RecoveryClient) => x.claimById(id), [id]));
  const action = useAction();
  const prefs = usePrefs();
  const [missing, setMissing] = useState(false);
  if (!c) return error ? <ErrorNote message={error.message} retry={error.code === "NOT_IMPLEMENTED" ? undefined : reload} /> : <Loading />;
  const decide = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get("reason")).trim();
    const decision = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value;
    if (decision !== "approve" && decision !== "reject") return;
    if (reason.length < 3) { setMissing(true); return; }
    setMissing(false);
    if (decision === "reject" && prefs.confirmReject && !window.confirm("Reject this claim? The student will see that it wasn’t approved.")) return;
    void action.run(() => client.decide(id, decision, reason));
  };
  const expired = !!c.pickup && !c.pickup.used && Date.parse(c.pickup.expiresAt) <= Date.parse(new Date().toISOString());
  return (
    <>
      <header className="side-tag big" data-stage={STAGE[c.status]}>
        <span className="code">{tagNumber(c.reportId)}</span>
        <div className="grow" style={{ flexBasis: 200 }}><h2 style={{ fontSize: 26, letterSpacing: "-0.02em" }}>{c.item.description}</h2><p>Handed in {[c.locationName && `at: ${c.locationName}`, when(c.item.occurred_at)].filter(Boolean).join(", ")}</p>{c.custodyNote && <p>Kept at: {c.custodyNote}</p>}</div>
        <ItemPicture category={c.item.category} size={80} />
        <Progress stage={STAGE[c.status]} />
      </header>
      {c.status === "submitted" && c.otherClaimIds.length > 0 && (
        <div className="note warn" style={{ alignItems: "center", flexWrap: "wrap", fontSize: 16 }}><Icon name="people" size={24} /><p className="grow" style={{ flexBasis: 240 }}><strong>Someone else has claimed this item too.</strong> Read both claims before you decide.</p><Link href={`/staff/claims/${c.otherClaimIds[0]}`} style={{ fontWeight: 700 }}>See the other claim</Link></div>
      )}
      <div className="two">
        <section className="card"><h2>What the student says</h2><p className="mute small">Sent privately {when(c.submittedAt)}</p><p style={{ fontSize: 18, marginTop: 12, overflowWrap: "anywhere" }}>{c.evidence}</p></section>
        <section className="card"><h2>What the desk recorded</h2><p className="mute small">Never shown to students</p><p style={{ fontSize: 18, marginTop: 12, overflowWrap: "anywhere" }}>{c.deskRecord}</p></section>
      </div>
      {c.reasons.length > 0 && <div className="inline-why"><strong>Why it was suggested</strong><Reasons items={c.reasons} /></div>}
      {c.status === "submitted" && (
        <form className="card decide" onSubmit={decide} key={id}>
          <label className="field">Reason for your decision<input className="input" name="reason" maxLength={500} autoComplete="off" aria-invalid={missing} aria-describedby={missing ? "reason-error" : undefined} /></label>
          <button className="btn danger" name="decision" value="reject" disabled={action.busy}>Reject claim</button>
          <button className="btn" name="decision" value="approve" disabled={action.busy}>Approve and reserve</button>
          {missing && <p id="reason-error" role="alert" style={{ flexBasis: "100%", color: "var(--red)" }}>Write a short reason first.</p>}
        </form>
      )}
      {action.error && <ErrorNote message={action.error.message} />}
      {c.status === "approved" && (
        <section className="card stack" style={{ alignItems: "flex-start" }}>
          <div><h2>Approved and reserved</h2><p>Your reason: {c.decisionReason}</p></div>
          {c.pickup && !expired
            ? <><p>The student has a pickup pass. It works until {when(c.pickup.expiresAt).replace(/^today at /, "")}.</p><Link className="btn" href="/staff/handover">Hand it over</Link></>
            : <>{expired && <p>The last pass has expired.</p>}<button type="button" className="btn" disabled={action.busy} onClick={() => void action.run(() => client.issuePickup(id))}>Create pickup pass</button></>}
        </section>
      )}
      {c.status === "rejected" && <section className="card"><h2>Rejected</h2><p>Your reason: {c.decisionReason}</p><p className="mute small">The student only sees that the claim wasn’t approved.</p></section>}
      {c.status === "returned" && <div className="note good"><Icon name="check" /><p><strong>Returned to the owner.</strong> This case is closed.</p></div>}
    </>
  );
}
export const PickClaim = () => <p className="mute">Choose a claim to compare the student’s proof with the desk’s record.</p>;

/* ---------- Handover ---------- */
export function Handover() {
  const client = useRecovery();
  const { busy, error, run } = useAction();
  const [done, setDone] = useState<ClaimListItem | null>(null);
  const ready = useLoad(allClaims).data?.filter((c) => c.status === "approved");
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const code = String(new FormData(e.currentTarget).get("code"));
    setDone(null);
    void run(async () => setDone(await client.handover(code)));
  };
  return (
    <>
      <h1>Hand over an item</h1>
      <Facts items={[[ready?.length, "Ready for pickup"], ["1×", "Each pass works once"], ["4 h", "Until a pass expires"]]} />
      <form className="card stack form" onSubmit={submit} key={done?.id ?? "open"}>
        <label className="field">Pickup code<small>Under the QR code on the student’s pass</small><input className="input" name="code" required autoComplete="off" autoCapitalize="characters" spellCheck={false} /></label>
        <label className="check"><input type="checkbox" required />I checked their student ID.</label>
        <button className="btn" disabled={busy} style={{ alignSelf: "flex-start" }}>{busy ? "Checking…" : "Confirm handover"}</button>
      </form>
      {error && <div className="form"><ErrorNote message={error.message} /></div>}
      {!!ready?.length && <section className="queue form"><h2>Waiting for pickup</h2>{ready.map((c) => <QueueRow key={c.id} c={c} />)}</section>}
      {done && <div className="note good form" role="status"><Icon name="check" /><p><strong>{done.item.description}</strong> is returned. The pass can’t be used again.</p></div>}
    </>
  );
}

/* ---------- History ---------- */
export function History() {
  const when = useWhen();
  const { data, error, reload } = useLoad(allHistory);
  return (
    <>
      <h1>History</h1>
      {error && <ErrorNote message={error.message} retry={error.code === "NOT_IMPLEMENTED" ? undefined : reload} />}
      {!data && !error && <Loading />}
      {data?.length === 0 && <p>Nothing has happened yet.</p>}
      {!!data?.length && <ul className="list">{data.map((e) => <li key={e.id}><div className="grow"><strong>{e.text}</strong><p className="mute small">{e.itemName}</p></div><span className="mute small">{when(e.at)}</span></li>)}</ul>}
    </>
  );
}

/* ---------- Analytics ---------- */
const RANGES = [["7", "Last 7 days", 7], ["30", "Last 30 days", 30], ["all", "All time", null]] as const;
export function AnalyticsPage() {
  const { demo } = useRecovery();
  const { data, error, reload } = useLoad(allAnalytics);
  const { data: items } = useLoad(allItems), { data: locations } = useLoad(allLocations);
  const [range, setRange] = useState<(typeof RANGES)[number][0]>("30");
  const [now] = useState(() => Date.now());
  const days = RANGES.find((r) => r[0] === range)![2];
  const from = days === null ? null : now - days * 86_400_000;
  const inRange = (iso: string) => from === null || Date.parse(iso) >= from;
  const logged = items?.filter((i) => inRange(i.created_at));
  const back = data?.returns?.filter((r) => inRange(r.loggedAt));
  const typical = back ? median(back.map((r) => hoursBetween(r.loggedAt, r.returnedAt))) : null;
  const places = (locations ?? []).map((l) => ({ name: l.name, n: logged?.filter((i) => i.location_id === l.id).length ?? 0 })).filter((x) => x.n).sort((x, y) => y.n - x.n);
  const since = from === null ? "since the desk started" : `since ${new Date(from).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
  return (
    <>
      <div className="between" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <div><h1>Analytics</h1><p className="mute" style={{ marginTop: 6 }}>Are items getting back to students, and how long does it take?</p></div>
        <div className="segments" role="group" aria-label="Date range">
          {RANGES.map(([key, label]) => <button key={key} type="button" aria-pressed={range === key} onClick={() => setRange(key)}>{label}</button>)}
        </div>
      </div>
      {demo && <div className="note"><Icon name="alert" /><p>Demo data: these numbers aren’t real until they come from the campus system.</p></div>}
      {error && <ErrorNote message={error.message} retry={reload} />}
      {(!items || !data) && !error && <Loading />}
      {logged && data && (
        <>
          <Facts items={[[logged.length, "Items logged"], [back ? back.length : "–", "Returned to their owner"], [back ? span(typical) : "–", "Median time from intake to pickup"]]} />
          <p>{back
            ? <><strong>{back.length} of {logged.length}</strong> items logged {since} are back with their owner{typical !== null && <>, usually after about <strong>{span(typical)}</strong></>}.</>
            : "Return times appear here once handovers are recorded by the campus system."}</p>
          <section className="card" style={{ maxWidth: 760 }}>
            <h2>Where most items are handed in</h2><p className="mute small">Items logged {since}</p>
            {places.length ? <Bars rows={places} /> : <p className="mute" style={{ marginTop: 12 }}>No places recorded in this period.</p>}
          </section>
        </>
      )}
    </>
  );
}

/* ---------- Settings ---------- */
const PREF_LABELS: [keyof Prefs, string, string][] = [
  ["large", "Larger text", "Makes every staff page easier to read."],
  ["contrast", "Stronger contrast", "Darker lines and text."],
  ["clock24", "24-hour clock", "Shows 14:30 instead of 2:30 PM."],
  ["confirmReject", "Ask before rejecting a claim", "One more click, so nobody rejects a claim by mistake."],
];
export function Settings() {
  const { demo } = useRecovery();
  const prefs = usePrefs();
  const [reset, setReset] = useState(false);
  return (
    <>
      <div><h1>Settings</h1><p className="mute" style={{ marginTop: 6 }}>These choices are saved on this computer only.</p></div>
      <section className="card form stack">
        <h2>Display and safety</h2>
        {PREF_LABELS.map(([key, label, help]) => (
          <label key={key} className="check"><input type="checkbox" checked={prefs[key]} onChange={() => savePrefs({ ...prefs, [key]: !prefs[key] })} /><span><strong>{label}</strong><br /><span className="mute small">{help}</span></span></label>
        ))}
      </section>
      <section className="card form stack" style={{ alignItems: "flex-start" }}>
        <h2>Pickup passes</h2>
        <p>A pass works once and expires after 4 hours. Staff check the student’s ID before handing anything over.</p>
      </section>
      {demo ? (
        <section className="card form stack" style={{ alignItems: "flex-start" }}>
          <div><h2>Demo data</h2><p>Everything here is made up and stays in this browser.</p></div>
          <button type="button" className="btn" onClick={() => { resetDemo(); setReset(true); }}>Start the demo over</button>
          {reset && <p role="status">Demo data reset.</p>}
        </section>
      ) : <section className="card form stack" style={{ alignItems: "flex-start" }}><h2>Account</h2><form action={signOut}><button className="btn">Sign out</button></form></section>}
    </>
  );
}
