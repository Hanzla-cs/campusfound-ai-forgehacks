"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { signOut } from "@/app/auth/session/sign-out";
import { cleanCode, isCode, neededChecks, needsTwoPeople, tagNumber, type Check, type ClaimDetail, type ClaimRow, type ClaimState, type Handed, type HandoverPreview, type PastClaim, type PastClaims, type PastClaimsQuery, type RecoveryClient, type RejectReason, type Stage } from "@/features/recovery/client";
import { resetDemo, switchDemoStaff } from "@/features/recovery/demo";
import { useAction, useFormKey, useLoad, useRecovery } from "@/features/recovery/provider";
import { Category, type InventoryRecord, type InventorySummary } from "@/types/contracts";
import { PhotoField, photoIn, preparePhoto } from "@/features/ui/photo";
import { OnceForm, SendButton } from "@/features/ui/once-form";
import { Brand, CATEGORY_LABEL, ErrorNote, Icon, ItemFields, ItemPicture, Loading, Progress, readItemFields, Reasons, waited, when } from "@/features/ui/parts";

const allClaims = (c: RecoveryClient) => c.claims();
const pendingClaims = (c: RecoveryClient) => c.pendingClaims();
const allPickups = (c: RecoveryClient) => c.pickups();
const allItems = (c: RecoveryClient) => c.inventory();
const allDeposits = (c: RecoveryClient) => c.deposits();
const allHistory = (c: RecoveryClient) => c.history();
const allLocations = (c: RecoveryClient) => c.locations();
const allSuggestions = (c: RecoveryClient) => c.suggestions();
const allDesks = (c: RecoveryClient) => c.desks();
const allTotals = (c: RecoveryClient) => c.totals();
const allTime = (c: RecoveryClient) => c.period(null);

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

const LINKS = [["Dashboard", "/staff"], ["Analytics", "/staff/analytics"], ["Quick drop-off", "/staff/dropoff"], ["Found items", "/staff/items"], ["Matches", "/staff/matches"], ["Claims", "/staff/claims"], ["Handover", "/staff/handover"], ["History", "/staff/history"], ["Settings", "/staff/settings"]] as const;
/** Campus-wide lists the live system has no endpoint for yet. Only the labeled demo links to them. */
const DEMO_ONLY: string[] = ["/staff/matches", "/staff/history"];
export function StaffShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { demo } = useRecovery();
  const { data: open } = useLoad(pendingClaims);
  const prefs = usePrefs();
  return (
    <div className={["staff", prefs.large && "large", prefs.contrast && "contrast"].filter(Boolean).join(" ")}>
      <nav aria-label="Staff">
        <Brand href="/staff" />
        {LINKS.filter(([, href]) => demo || !DEMO_ONLY.includes(href)).map(([label, href]) => {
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
function span(hours: number | null) {
  if (hours === null) return "–";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  return hours < 48 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} days`;
}
const totalHours = (seconds: number | null) => seconds === null ? null : seconds / 3600;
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
  // Only the browser knows the local day. The server would write its own, which differs in the evening.
  const dateLabel = useSyncExternalStore(never, () => new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" }), () => "\u00a0");
  const { demo } = useRecovery();
  const when = useWhen();
  const claims = useLoad(allClaims), items = useLoad(allItems), deposits = useLoad(allDeposits), stats = useLoad(allTime);
  const { data: matches } = useLoad(allSuggestions), { data: history } = useLoad(allHistory), { data: locations } = useLoad(allLocations);
  const open = claims.data?.filter((c) => c.status === "submitted") ?? [];
  const ready = claims.data?.filter((c) => c.status === "approved") ?? [];
  const inReview = new Set(open.map((c) => c.item.id));
  const count = (f: (i: InventoryRecord) => boolean) => items.data?.filter(f).length;
  const today = new Date().toDateString();
  const unchecked = deposits.data ?? [];
  const stops: [string, number | undefined, string][] = [
    ["Needs checking", deposits.data?.length, "var(--edge)"],
    ["At the desk", count((i) => i.status === "available" && !inReview.has(i.id)), "#fff"],
    ["In review", claims.data && count((i) => i.status === "available" && inReview.has(i.id)), "var(--lilac)"],
    ["Ready for pickup", count((i) => i.status === "reserved"), "var(--gold)"],
    ["Returned", count((i) => i.status === "returned"), "var(--mint)"],
  ];
  const tiles: [string, string, string][] = [
    [claims.data ? String(open.length) : "–", "Claims to review", "/staff/claims"],
    [claims.data ? String(ready.length) : "–", "Ready for pickup", "/staff/handover"],
    [String(count((i) => new Date(i.received_at).toDateString() === today) ?? "–"), "Handed in today", "/staff/items?show=today"],
    [stats.data ? span(stats.data.medianHours) : "–", "Median time from intake to pickup", "/staff/analytics"],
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
        <div><h1>Campus desk</h1><p className="mute">{dateLabel}</p></div>
        <div className="row" style={{ flexWrap: "wrap" }}><Link className="btn plain" href="/staff/handover">Hand over an item</Link><Link className="btn" href="/staff/dropoff">Quick drop-off</Link></div>
      </div>
      {(items.error || claims.error || deposits.error) && <ErrorNote message={(items.error ?? claims.error ?? deposits.error)!.message} retry={() => { items.reload(); claims.reload(); deposits.reload(); }} />}
      {unchecked.length > 0 && <div className="note" style={{ alignItems: "center" }}><Icon name="alert" /><p className="grow"><strong>{unchecked.length} {unchecked.length === 1 ? "drop-off needs" : "drop-offs need"} checking.</strong> Students can’t find {unchecked.length === 1 ? "it" : "them"} until you do.</p><Link href="/staff/dropoff" style={{ fontWeight: 700 }}>Check now</Link></div>}
      <div className="tiles">{tiles.map(([n, label, href]) => <Link key={label} href={href} className="card tile"><span className="code">{n}</span>{label}<span className="view">View details<Icon name="next" size={16} /></span></Link>)}</div>
      <section className="card">
        <h2>Where items are now</h2>
        {!demo && <NewestOnly items={items.data} />}
        <ol className="stops">{stops.map(([label, n, dot]) => <li key={label} style={{ "--dot": dot } as CSSProperties}><span className="code">{n ?? "–"}</span>{label}</li>)}</ol>
      </section>
      <div className={demo ? "three" : "two"}>
        <Panel title="Needs attention" href="/staff/claims" more="All claims">
          {claims.data && !attention.length && <p className="mute">Nothing is waiting.</p>}
          <ul className="minis">{attention.map((x) => <Mini key={x.id} href={`/staff/claims/${x.id}`} title={x.title} meta={x.meta} warn={x.warn} />)}</ul>
        </Panel>
        {demo && <Panel title="Possible matches" href="/staff/matches" more="All matches">
          {matches && !withMatch.length && <p className="mute">No new matches.</p>}
          <ul className="minis">{withMatch.slice(0, 3).map((m) => <Mini key={m.report.id} href="/staff/matches" tag={tagNumber(m.report.id)} title={m.report.description} meta={`May match: ${m.candidates[0].description}`} />)}</ul>
        </Panel>}
        <Panel title="Waiting for pickup" href="/staff/handover" more="Handover">
          {claims.data && !ready.length && <p className="mute">Nobody is due to collect.</p>}
          <ul className="minis">{ready.slice(0, 3).map((c) => <Mini key={c.id} href={`/staff/claims/${c.id}`} tag={tagNumber(c.reportId)} title={c.item.description} meta="Student makes the pass at the desk" />)}</ul>
        </Panel>
        <Panel title="Newest found items" href="/staff/items" more="Found items">
          <ul className="minis">{items.data?.slice(0, 4).map((i) => <li key={i.id}><Link href={`/staff/items/${i.id}`} className="mini"><ItemPicture category={i.category} size={30} /><span className="grow"><strong className="clamp">{i.description}</strong><span className="mute small">Handed in {when(i.received_at)}</span></span><Icon name="next" size={18} /></Link></li>)}</ul>
        </Panel>
        {demo && <Panel title="Latest activity" href="/staff/history" more="History">
          <ul className="minis">{history?.slice(0, 4).map((e) => <li key={e.id} className="mini"><span className="grow"><strong>{e.text}</strong><span className="mute small clamp">{e.itemName}, {when(e.at)}</span></span></li>)}</ul>
        </Panel>}
        <Panel title="Where things are found" href="/staff/analytics" more="Analytics">
          {places.length > 0 ? <Bars rows={places} /> : <p className="mute">No places recorded yet.</p>}
        </Panel>
      </div>
    </>
  );
}

/* ---------- Found items ---------- */
/** The list stops at 100, so any number counted from it does too. */
const NewestOnly = ({ items }: { items?: InventorySummary[] }) => items && items.length >= 100 ? <p className="mute small">Counted from the newest 100 items.</p> : null;
const ITEM_STATUS: Record<InventorySummary["status"], string> = { unverified: "Needs checking", available: "At the desk", reserved: "Reserved", returned: "Returned" };
type Show = "today" | InventorySummary["status"];
const SHOW: [Show, string][] = [["today", "Handed in today"], ["unverified", "Need checking"], ["available", "At the desk"], ["reserved", "Reserved for pickup"], ["returned", "Returned"]];
const isShown = (i: InventoryRecord, show: Show) => show === "today" ? new Date(i.received_at).toDateString() === new Date().toDateString() : i.status === show;
export function Items({ today = false }: { today?: boolean }) {
  const when = useWhen();
  const { data, error, reload } = useLoad(allItems);
  const { data: locations } = useLoad(allLocations);
  const [query, setQuery] = useState("");
  const [show, setShow] = useState<Show | null>(today ? "today" : null);
  const shown = data?.filter((i) => (!show || isShown(i, show)) && `${i.description} ${i.reference} ${i.color ?? ""} ${CATEGORY_LABEL[i.category]}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <div className="between" style={{ flexWrap: "wrap" }}><h1>Found items</h1><Link className="btn" href="/staff/items/new">Add a found item</Link></div>
      {data && <div className="facts" role="group" aria-label="Show only">{SHOW.map(([key, label]) => <button key={key} type="button" className="card" aria-pressed={show === key} onClick={() => setShow(show === key ? null : key)}><span className="code">{data.filter((i) => isShown(i, key)).length}</span>{label}</button>)}</div>}
      <label className="field" style={{ maxWidth: 420 }}>Search<input className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      {error && <ErrorNote message={error.message} retry={reload} />}
      {!data && !error && <Loading />}
      {show && <div className="row" style={{ flexWrap: "wrap" }}><p role="status">Showing: <strong>{SHOW.find(([key]) => key === show)![1]}</strong></p><button type="button" className="btn quiet" onClick={() => { document.querySelector<HTMLElement>(".facts [aria-pressed=true]")?.focus(); setShow(null); }}>Show all items</button></div>}
      {shown?.length === 0 && <p>{query ? "Nothing matches your search." : show ? "No items here right now." : "No items yet. Add the first one when someone hands something in."}</p>}
      <NewestOnly items={data} />
      {!!shown?.length && (
        <ul className="list">
          {shown.map((i) => (
            <li key={i.id} className="opens">
              <ItemPicture category={i.category} size={40} />
              <div className="grow"><Link href={`/staff/items/${i.id}`}>{i.description}</Link><p className="mute small">{[i.reference, `handed in ${when(i.received_at)}`].join(", ")}</p><p className="mute small">Found {[locations?.find((l) => l.id === i.location_id)?.name, when(i.occurred_at)].filter(Boolean).join(", ")}</p></div>
              {i.status === "unverified" && <Link href={`/staff/dropoff/${i.id}`} style={{ fontWeight: 650 }}>Check it</Link>}
              <span className="status" data-s={i.status}>{ITEM_STATUS[i.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
/** One item, however old. The hidden detail stays with the claim review, where it is compared with the proof. */
export function FoundItem({ id }: { id: string }) {
  const when = useWhen();
  const { data: item, error, reload } = useLoad(useCallback((c: RecoveryClient) => c.item(id), [id]));
  const photos = useLoad(useCallback((c: RecoveryClient) => c.photos(id), [id]));
  const claims = useLoad(allClaims), { data: locations } = useLoad(allLocations), { data: desks } = useLoad(allDesks);
  const back = <Link href="/staff/items" style={{ alignSelf: "flex-start", fontWeight: 650 }}>Back to found items</Link>;
  if (!item) return !error ? <Loading /> : error.code === "NOT_FOUND" ? <><h1>Item not found</h1>{back}</> : <ErrorNote message={error.message} retry={reload} />;
  const place = (at: string | null) => [...(locations ?? []), ...(desks ?? [])].find((l) => l.id === at)?.name;
  const open = claims.data?.filter((c) => c.item.id === id) ?? [];
  const facts: [string, string | null | undefined][] = [
    ["Reference", item.reference], ["Type", CATEGORY_LABEL[item.category]], ["Color", item.color],
    ["Found", [place(item.location_id), when(item.occurred_at)].filter(Boolean).join(", ")],
    ["Handed in", [place(item.received_location_id), when(item.received_at)].filter(Boolean).join(", ")], ["Kept at", item.storage_location],
  ];
  return (
    <>
      {back}
      <div className="row" style={{ flexWrap: "wrap", gap: 16 }}>
        <ItemPicture category={item.category} size={64} />
        <h1 className="grow" style={{ flexBasis: 240, overflowWrap: "anywhere" }}>{item.description}</h1>
        <span className="status" data-s={item.status} style={item.status === "available" ? { background: "#fff" } : undefined}>{ITEM_STATUS[item.status]}</span>
      </div>
      {item.status === "unverified" && <div className="note" style={{ alignItems: "center", flexWrap: "wrap" }}><Icon name="alert" /><p className="grow"><strong>This item needs checking.</strong> Students can’t find it until you do.</p><Link className="btn" href={`/staff/dropoff/${id}`}>Check this item</Link></div>}
      {item.status === "reserved" && <div className="note" style={{ alignItems: "center", flexWrap: "wrap" }}><Icon name="check" /><p className="grow"><strong>Reserved for its owner.</strong> The student shows a pickup pass at the desk.</p><Link className="btn" href="/staff/handover">Hand it over</Link></div>}
      <div className="two">
        <section className="card"><h2>Details</h2><dl className="stack" style={{ marginTop: 12 }}>{facts.filter(([, text]) => text).map(([label, text]) => <div key={label}><dt className="mute small">{label}</dt><dd style={{ margin: 0, fontSize: 18, overflowWrap: "anywhere" }}>{text}</dd></div>)}</dl></section>
        <section className="card stack">
          <div><h2>Photos</h2><p className="mute small">Students never see these.</p></div>
          {photos.error && <ErrorNote message={photos.error.message} retry={photos.reload} />}
          {!photos.data && !photos.error && <Loading />}
          {photos.data?.length === 0 && <p>No photos were added.</p>}
          {/* eslint-disable-next-line @next/next/no-img-element -- short-lived private links must not go through the image cache */}
          {!!photos.data?.length && <div className="photos">{photos.data.map((p, n) => <img key={p.id} src={p.url} alt={`Photo ${n + 1} of the item`} />)}</div>}
        </section>
      </div>
      {claims.error && <ErrorNote message={claims.error.message} retry={claims.reload} />}
      {open.length > 0 && <section className="card panel"><h2>{open.length === 1 ? "Open claim" : "Open claims"}</h2><ul className="minis">{open.map((c) => <Mini key={c.id} href={`/staff/claims/${c.id}`} tag={tagNumber(c.reportId)} title={c.status === "approved" ? "Approved, waiting for pickup" : "Waiting for a decision"} meta={`Claimed ${when(c.submittedAt)}`} />)}</ul></section>}
    </>
  );
}
export function NewItem() {
  const client = useRecovery();
  const router = useRouter();
  const { data: locations } = useLoad(allLocations);
  const { busy, error, run } = useAction(), formKey = useFormKey();
  const [invalid, setInvalid] = useState("");
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    let fields: ReturnType<typeof readItemFields>;
    try { fields = readItemFields(form); setInvalid(""); } catch (err) { setInvalid((err as Error).message); return; }
    const custodyNote = String(form.get("custodyNote")).trim() || null;
    void run(async () => { await client.registerFound({ ...fields, privateEvidence: String(form.get("privateEvidence")).trim(), custodyNote }, formKey.current()); formKey.saved(); router.push("/staff/items"); });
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

/* ---------- Quick drop-off ---------- */
const ItemPhoto = () => <PhotoField label="Photo">Optional. An AI service may compare it with students’ photos. Never photograph ID cards, bank cards, the cut of a key, or the hidden detail.</PhotoField>;
const CategoryField = ({ value = "" }: { value?: string }) => <label className="field">Type<select className="input" name="category" required defaultValue={value}><option value="" disabled>Choose a type</option>{Category.options.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></label>;
export function DropOff() {
  const client = useRecovery();
  const when = useWhen();
  const desks = useLoad(allDesks), items = useLoad(allDeposits);
  const { data: locations } = useLoad(allLocations);
  const { busy, error, run } = useAction(), formKey = useFormKey();
  const [saved, setSaved] = useState<{ item: InventoryRecord; photoError: string | null } | null>(null);
  const [desk, setDesk] = useState("");
  const waiting = items.data;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget), text = (name: string) => String(form.get(name) ?? "").trim() || null;
    void run(async () => {
      const item = await client.quickIntake({ category: Category.parse(form.get("category")), receivedLocationId: desk, color: text("color"), description: text("description"), foundLocationId: text("foundLocationId") }, formKey.current());
      formKey.saved();
      const photo = photoIn(form);
      let photoError: string | null = null;
      if (photo) { try { await client.addPhoto(item.id, await preparePhoto(photo)); } catch (err) { photoError = (err as Error).message; } }
      setSaved({ item, photoError });
    });
  };
  return (
    <>
      <div><h1>Quick drop-off</h1><p className="mute" style={{ marginTop: 6 }}>Take the item in now, add the details later. The finder doesn’t need an account or a name.</p></div>
      <div className="two">
        {saved ? (
          <section className="card stack" role="status" style={{ background: "var(--mint)", alignItems: "flex-start" }}>
            <h2>Received. Write this on the label:</h2>
            <p className="code reference">{saved.item.reference}</p>
            <p>{CATEGORY_LABEL[saved.item.category]}, {when(saved.item.received_at)}. Students can’t see it until someone checks it.</p>
            {saved.photoError && <ErrorNote message={`The item is saved, but the photo isn’t. ${saved.photoError} You can add it when you check the item.`} />}
            <div className="row" style={{ flexWrap: "wrap" }}><button type="button" className="btn" onClick={() => setSaved(null)}>Next drop-off</button><Link className="btn plain" href={`/staff/dropoff/${saved.item.id}`}>Check it now</Link></div>
          </section>
        ) : (
          <form className="card stack" onSubmit={submit}>
            <h2>Receive an item</h2>
            <CategoryField />
            <label className="field">Desk<select className="input" required value={desk} onChange={(e) => setDesk(e.target.value)}><option value="" disabled>Choose your desk</option>{desks.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
            {desks.error && <ErrorNote message={desks.error.message} retry={desks.reload} />}
            {desks.data?.length === 0 && <p className="small">No desk is allowed to take drop-offs yet. The project lead sets this up.</p>}
            <label className="field">Color<input className="input" name="color" maxLength={50} autoComplete="off" /></label>
            <label className="field">Where it was found<select className="input" name="foundLocationId" defaultValue=""><option value="">Not known</option>{locations?.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
            <label className="field">Short note<small>Optional</small><input className="input" name="description" minLength={3} maxLength={500} autoComplete="off" /></label>
            <ItemPhoto />
            <label className="check"><input type="checkbox" required />I am holding this item.</label>
            {error && <ErrorNote message={error.message} />}
            <button className="btn" disabled={busy}>{busy ? "Saving…" : "Receive item"}</button>
          </form>
        )}
        <section className="stack" style={{ gap: 12 }} aria-label="Needs checking">
          <h2>Needs checking{waiting ? ` (${waiting.length})` : ""}</h2>
          {items.error && <ErrorNote message={items.error.message} retry={items.reload} />}
          {!waiting && !items.error && <Loading />}
          {waiting?.length === 0 && <p className="mute">Every drop-off has been checked.</p>}
          {!!waiting?.length && <ul className="list">{waiting.map((i) => (
            <li key={i.id}><ItemPicture category={i.category} size={40} /><div className="grow"><strong style={{ whiteSpace: "nowrap" }}>{i.reference}</strong><p className="mute small">{[CATEGORY_LABEL[i.category], i.color, when(i.received_at)].filter(Boolean).join(", ")}</p></div><Link className="btn plain" style={{ minHeight: 44, fontSize: 16 }} href={`/staff/dropoff/${i.id}`}>Check it</Link></li>
          ))}</ul>}
        </section>
      </div>
    </>
  );
}
export function CheckDeposit({ id }: { id: string }) {
  const client = useRecovery();
  const router = useRouter();
  const when = useWhen();
  const { data: item, error, reload } = useLoad(useCallback((c: RecoveryClient) => c.item(id), [id]));
  const photos = useLoad(useCallback((c: RecoveryClient) => c.photos(id), [id]));
  const save = useAction(), upload = useAction();
  if (!item) return !error ? <Loading /> : error.code === "NOT_FOUND" ? <><h1>Item not found</h1><Link href="/staff/dropoff">Back to quick drop-off</Link></> : <ErrorNote message={error.message} retry={reload} />;
  if (item.status !== "unverified") return <><h1>{item.reference}</h1><div className="note good"><Icon name="check" /><p>This item has been checked. Status: {ITEM_STATUS[item.status]}.</p></div><Link href="/staff/dropoff">Back to quick drop-off</Link></>;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (save.busy) return;
    const form = new FormData(e.currentTarget), text = (name: string) => String(form.get(name) ?? "").trim();
    void save.run(async () => {
      await client.verifyDeposit(id, { description: text("description"), privateEvidence: text("privateEvidence"), storageLocation: text("storageLocation"), category: Category.parse(form.get("category")), color: text("color") || null });
      router.push("/staff/dropoff");
    });
  };
  const addPhoto = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const target = e.currentTarget, photo = photoIn(new FormData(target));
    if (!photo || upload.busy) return;
    void upload.run(async () => { await client.addPhoto(id, await preparePhoto(photo)); target.reset(); });
  };
  return (
    <>
      <div><h1>Check {item.reference}</h1><p className="mute" style={{ marginTop: 6 }}>Dropped off {when(item.received_at)}. After this, students can find it and claim it.</p></div>
      <section className="card stack form">
        <h2>Photos</h2><p className="mute small">Students never see these. When photo matching is on, the first one is sent to an AI service to compare with students’ photos.</p>
        {photos.error && <ErrorNote message={photos.error.message} retry={photos.reload} />}
        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived private links must not go through the image cache */}
        {!!photos.data?.length && <div className="photos">{photos.data.map((p, n) => <img key={p.id} src={p.url} alt={`Photo ${n + 1} of the item`} />)}</div>}
        {(photos.data?.length ?? 0) < 3 && <form className="stack" onSubmit={addPhoto}><ItemPhoto />{upload.error && <ErrorNote message={upload.error.message} />}<button className="btn plain" disabled={upload.busy} style={{ alignSelf: "flex-start" }}>{upload.busy ? "Sending…" : "Add photo"}</button></form>}
      </section>
      <form className="stack form" onSubmit={submit}>
        <section className="card stack">
          <div><h2>What students may see</h2><p className="mute small">Keep it general. Leave out anything only the owner would know.</p></div>
          <label className="field">What is it?<input className="input" name="description" required minLength={3} maxLength={500} autoComplete="off" defaultValue={item.description === "Drop-off awaiting description" ? "" : item.description} /></label>
          <CategoryField value={item.category} />
          <label className="field">Color<input className="input" name="color" maxLength={50} autoComplete="off" defaultValue={item.color ?? ""} /></label>
        </section>
        <section className="card stack" style={{ background: "var(--lilac)" }}>
          <div className="row" style={{ alignItems: "flex-start" }}><Icon name="lock" size={24} /><div><h2>Only for desk staff</h2><p className="small">You compare this with the student’s proof later. Students and the AI never see it.</p></div></div>
          <label className="field">Hidden detail<textarea className="input" name="privateEvidence" rows={3} required minLength={3} maxLength={1000} /></label>
          <label className="field">Where it’s kept<input className="input" name="storageLocation" required maxLength={120} placeholder="Shelf B4" autoComplete="off" defaultValue={item.storage_location ?? ""} /></label>
        </section>
        {save.error && <ErrorNote message={save.error.message} />}
        <div className="row"><button className="btn" disabled={save.busy}>{save.busy ? "Saving…" : "Confirm item"}</button><Link className="btn quiet" href="/staff/dropoff">Back</Link></div>
      </form>
    </>
  );
}

/* ---------- Possible matches ---------- */
export function Suggestions() {
  const when = useWhen();
  const { data, error, reload } = useLoad(allSuggestions);
  const rules = data?.some((s) => s.candidates.some((c) => c.method === "rules_only"));
  return (
    <>
      <div><h1>Possible matches</h1><p className="mute" style={{ marginTop: 6 }}>Open reports and found items that may belong together. These are suggestions: the student sends proof, then you decide.</p></div>
      {rules && <div className="note"><Icon name="alert" /><p>These matches come from simple rules (type, description, color, place and time), not from the AI.</p></div>}
      {error && <ErrorNote message={error.code === "NOT_IMPLEMENTED" ? "This overview isn’t connected yet. Students can already look for matches from their own report, and their claims appear under Claims." : error.message} retry={error.code === "NOT_IMPLEMENTED" ? undefined : reload} />}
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
function QueueRow({ c }: { c: ClaimRow }) {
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
    <div className="between" style={{ flexWrap: "wrap" }}><h1>{data ? `${open.length} ${open.length === 1 ? "claim" : "claims"} to review` : "Claims"}</h1><Link className="btn plain" href="/staff/claims/history">Claim history</Link></div>
    {data && <Facts items={[[open.length, "Waiting for a decision"], [oldest ? waited(oldest).replace("Waiting ", "") : "–", "Longest wait"], [new Set(open.filter((c) => c.competing).map((c) => c.item.id)).size, "Items claimed by two or more"], [ready.length, "Ready for pickup"]]} />}
    <div className="review">
      <section className="queue" aria-label="Claims">
        {error && <ErrorNote message={error.message} retry={error.code === "NOT_IMPLEMENTED" ? undefined : reload} />}
        {!data && !error && <Loading />}
        {data && !open.length && !ready.length && <p className="mute">Nothing is waiting. Decided claims are in the claim history.</p>}
        {open.map((c) => <QueueRow key={c.id} c={c} />)}
        {ready.length > 0 && <h2 style={{ marginTop: 12 }}>Waiting for pickup</h2>}
        {ready.map((c) => <QueueRow key={c.id} c={c} />)}
      </section>
      <div className="stack" style={{ gap: 20 }}>{children}</div>
    </div>
    </>
  );
}
const CHECK_TEXT: Record<Check, string> = {
  details_match: "The student’s detail matches what the desk recorded",
  context_match: "Where and when they lost it fits this item",
  provenance_verified: "Their proof of ownership is convincing",
  conflict_resolved: "I compared all claims for this item, and this one is the right one",
};
const REJECT_TEXT: Record<RejectReason, string> = {
  evidence_mismatch: "The proof doesn’t match the item", insufficient_evidence: "There isn’t enough proof", invalid_claim: "The claim isn’t valid",
};
const rejectText = (reason: string | null) => reason === "item_reserved_elsewhere" ? "Another claim for this item was approved" : reason === "approval_revoked" ? "Staff took back the approval" : REJECT_TEXT[reason as RejectReason] ?? "No reason recorded";

function Decide({ c }: { c: ClaimDetail }) {
  const client = useRecovery();
  const when = useWhen();
  const prefs = usePrefs();
  const { busy, error, run } = useAction();
  const checks = neededChecks(c.risk, c.flags), two = needsTwoPeople(c.risk, c.flags, c.recordedByMe);
  const step = !two || (c.firstCheck && !c.firstCheck.mine) ? "approve" : c.firstCheck ? "wait" : "verify";
  const confirm = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!busy && step !== "wait") void run(() => client.review(c.id, { action: step, checks }));
  };
  const reject = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    if (prefs.confirmReject && !window.confirm("Reject this claim? The student will see that it wasn’t approved.")) return;
    const reason = new FormData(e.currentTarget).get("reason") as RejectReason;
    void run(() => client.review(c.id, { action: "reject", reason }));
  };
  return (
    <>
      <section className="card stack">
        <div><h2>{step === "wait" ? "Waiting for a second staff member" : two ? (step === "verify" ? "First check" : "Second check") : "Your check"}</h2>
          {two && step !== "wait" && <p className="mute small">{c.risk === "high" ? "Valuable items need two different staff members." : c.flags.includes("duplicate_evidence") ? "Matching proof from two people needs two different staff members." : c.flags.length ? "An item that several people claimed needs two different staff members." : "You recorded this item, so another staff member has to check this claim too."}{c.firstCheck && ` The first check was done ${when(c.firstCheck.at)}.`}</p>}</div>
        {step === "wait" ? <p>You did the first check {when(c.firstCheck!.at)}. Someone else has to sign in and approve it. You can still reject the claim.</p> : (
          <form className="stack" key={step} onSubmit={confirm}>
            {checks.map((check) => <label key={check} className="check"><input type="checkbox" required />{CHECK_TEXT[check]}</label>)}
            <button className="btn" disabled={busy} style={{ alignSelf: "flex-start" }}>{busy ? "Saving…" : step === "verify" ? "Save first check" : "Approve and reserve"}</button>
          </form>
        )}
        {client.demo && two && <p className="small">Demo only: <button type="button" className="btn quiet" style={{ display: "inline", padding: 0, minHeight: 32, textDecoration: "underline" }} onClick={switchDemoStaff}>continue as the other staff member</button></p>}
      </section>
      <form className="card decide" onSubmit={reject}>
        <label className="field">Reason for rejecting<select className="input" name="reason" required defaultValue=""><option value="" disabled>Choose a reason</option>{Object.entries(REJECT_TEXT).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <button className="btn danger" disabled={busy}>Reject claim</button>
      </form>
      {error && <ErrorNote message={error.message} />}
      {/* A newer claim can cancel the first check without changing anything on this page. */}
      {error?.code === "CONFLICT" && two && step === "approve" && <button type="button" className="btn plain" disabled={busy} style={{ alignSelf: "flex-start" }} onClick={() => void run(() => client.review(c.id, { action: "verify", checks }))}>Save this as a new first check</button>}
    </>
  );
}
export function ClaimReview({ id }: { id: string }) {
  const client = useRecovery();
  const when = useWhen();
  const { data: c, error, reload } = useLoad(useCallback((x: RecoveryClient) => x.claimById(id), [id]));
  const { busy, error: failed, run } = useAction();
  const revoke = () => { if (!busy && window.confirm("Take back this approval? The student’s pickup pass stops working, and other claims it closed go back to review.")) void run(() => client.revoke(id)); };
  if (!c) return error ? <ErrorNote message={error.message} retry={reload} /> : <Loading />;
  const proof: [string, string | null | undefined][] = [["Only they know", c.evidence?.details], ["Where and when they had it", c.evidence?.context], ["How they can show it’s theirs", c.evidence?.provenance]];
  return (
    <>
      <header className="side-tag big" data-stage={STAGE[c.status]}>
        <span className="code">{tagNumber(c.reportId)}</span>
        <div className="grow" style={{ flexBasis: 200 }}><h2 style={{ fontSize: 26, letterSpacing: "-0.02em" }}>{c.item.description}</h2><p>{c.item.reference}, handed in {when(c.item.received_at)}</p><p>Found {[c.locationName, when(c.item.occurred_at)].filter(Boolean).join(", ")}</p>{c.custodyNote && <p>Kept at: {c.custodyNote}</p>}</div>
        <ItemPicture category={c.item.category} size={80} />
        <Progress stage={STAGE[c.status]} />
      </header>
      {c.status === "submitted" && c.flags.includes("competing_claim") && (
        <div className="note warn" style={{ alignItems: "center", flexWrap: "wrap", fontSize: 16 }}><Icon name="people" size={24} /><p className="grow" style={{ flexBasis: 240 }}><strong>Someone else has claimed this item too.</strong> Read every claim before you decide. Approving one rejects the others.</p>{c.otherClaimIds[0] && <Link href={`/staff/claims/${c.otherClaimIds[0]}`} style={{ fontWeight: 700 }}>See the other claim</Link>}</div>
      )}
      {c.status === "submitted" && c.flags.includes("duplicate_evidence") && <div className="note warn"><Icon name="alert" size={24} /><p><strong>Two people sent the same proof.</strong> One of them may have copied it.</p></div>}
      <div className="two">
        <section className="card"><h2>What the student says</h2><p className="mute small">Sent privately {when(c.submittedAt)}</p>
          {c.evidence ? <dl className="stack" style={{ marginTop: 12 }}>{proof.filter(([, text]) => text).map(([label, text]) => <div key={label}><dt className="mute small">{label}</dt><dd style={{ fontSize: 18, overflowWrap: "anywhere" }}>{text}</dd></div>)}</dl> : <p style={{ marginTop: 12 }}>No proof was saved.</p>}</section>
        <section className="card"><h2>What the desk recorded</h2><p className="mute small">Never shown to students</p><p style={{ fontSize: 18, marginTop: 12, overflowWrap: "anywhere" }}>{c.deskRecord ?? "No hidden detail was recorded."}</p></section>
      </div>
      {c.status === "submitted" && <Decide key={id} c={c} />}
      {c.status === "approved" && (
        <section className="card stack" style={{ alignItems: "flex-start" }}>
          <div><h2>Approved and reserved</h2><p>The student makes a pickup pass on their own phone at the desk. It works for 10 minutes.</p></div>
          <div className="row" style={{ flexWrap: "wrap" }}><Link className="btn" href="/staff/handover">Hand it over</Link><button type="button" className="btn quiet" disabled={busy} onClick={revoke}>Take back approval</button></div>
        </section>
      )}
      {c.status === "rejected" && (
        <section className="card stack" style={{ alignItems: "flex-start" }}>
          <div><h2>Rejected</h2><p>Reason: {rejectText(c.rejectReason)}</p><p className="mute small">The student only sees that the claim wasn’t approved, and can’t claim this item again unless you reopen the claim. Reopening starts every check again and keeps this rejection in the history.</p></div>
          <button type="button" className="btn plain" disabled={busy} onClick={() => void run(() => client.reopen(id))}>Reopen this claim</button>
        </section>
      )}
      {failed && <ErrorNote message={failed.message} />}
      {c.status === "withdrawn" && <section className="card"><h2>Withdrawn</h2><p>The student took this claim back.</p></section>}
      {c.status === "returned" && <div className="note good"><Icon name="check" /><p><strong>Returned to the owner.</strong> This case is closed.</p></div>}
      {c.timeline.length > 0 && <details className="card"><summary>History of this case</summary><ul className="minis">{c.timeline.map((e, n) => <li key={n} className="mini"><span className="grow"><strong>{e.text}</strong><span className="mute small" style={{ overflowWrap: "anywhere" }}>{e.by}{e.reason && `. Reason: ${rejectText(e.reason)}`}</span></span><span className="mute small">{when(e.at)}</span></li>)}</ul></details>}
    </>
  );
}
const CLAIM_STATUS: Record<ClaimState, string> = { submitted: "In review", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn", returned: "Returned" };
const CLAIM_FILTERS: [string, ClaimState[]][] = [["All", []], ...(["rejected", "withdrawn", "approved", "returned", "submitted"] as const).map((s): [string, ClaimState[]] => [CLAIM_STATUS[s], [s]])];
/** Every claim on this campus, decided ones included. Decided claims leave the queue, so this is the way back to them. */
export function ClaimHistory() {
  const client = useRecovery();
  const when = useWhen();
  const [query, setQuery] = useState<PastClaimsQuery>({ statuses: [], search: "" });
  const { data, error, reload } = useLoad(useCallback((c: RecoveryClient) => c.pastClaims(query), [query]));
  // Later pages belong to the first page they were loaded after, so a new search or a reload drops them.
  const [older, setOlder] = useState<{ first: PastClaims; claims: PastClaim[]; more: boolean } | null>(null);
  const { busy, error: failed, run } = useAction();
  const rest = older && older.first === data ? older : null;
  const shown = data && [...data.claims, ...(rest?.claims ?? [])], more = rest?.more ?? data?.more;
  const search = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); setQuery({ ...query, search: String(new FormData(e.currentTarget).get("search")).trim() }); };
  const next = () => void run(async () => {
    const page = await client.pastClaims({ ...query, after: shown!.at(-1) });
    setOlder({ first: data!, claims: [...(rest?.claims ?? []), ...page.claims], more: page.more });
  });
  return (
    <>
      <div><h2>Claim history</h2><p className="mute small">Every claim on this campus, the latest change first.</p></div>
      <form className="decide" onSubmit={search}>
        <label className="field">Search<input className="input" type="search" name="search" maxLength={100} autoComplete="off" placeholder="Tag, item reference or description" /></label>
        <button className="btn plain">Search</button>
      </form>
      <div className="segments" role="group" aria-label="Status" style={{ flexWrap: "wrap", alignSelf: "flex-start" }}>
        {CLAIM_FILTERS.map(([label, statuses]) => <button key={label} type="button" aria-pressed={query.statuses[0] === statuses[0]} onClick={() => setQuery({ ...query, statuses })}>{label}</button>)}
      </div>
      {error && <ErrorNote message={error.message} retry={reload} />}
      {!data && !error && <Loading />}
      {shown?.length === 0 && <p>{query.search || query.statuses.length ? "No claims match this search." : "No claims yet."}</p>}
      {!!shown?.length && <ul className="list">{shown.map((c) => (
        <li key={c.id}>
          <span className="code" style={{ fontSize: 28 }}>{c.tag}</span>
          <div className="grow" style={{ flexBasis: 220 }}><Link href={`/staff/claims/${c.id}`} style={{ fontWeight: 650 }}>{c.item.description}</Link><p className="mute small">{c.item.reference}, claimed {when(c.submittedAt)}</p><p className="mute small">Last change {when(c.updatedAt)}{c.status === "rejected" && `. Reason: ${rejectText(c.reason)}`}</p></div>
          <span className="status" data-s={c.status}>{CLAIM_STATUS[c.status]}</span>
        </li>
      ))}</ul>}
      {failed && <ErrorNote message={failed.message} />}
      {more && <button type="button" className="btn plain" disabled={busy} style={{ alignSelf: "flex-start" }} onClick={next}>{busy ? "Loading…" : "Show older claims"}</button>}
    </>
  );
}
export const PickClaim = () => <p className="mute">Choose a claim to compare the student’s proof with the desk’s record.</p>;

/* ---------- Handover ---------- */
interface Detector { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> }
const detectorClass = () => (globalThis as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
const never = () => () => {};
/** Reads the pass with the camera where the browser can. The typed code always works. */
function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let stopped = false, stream: MediaStream | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (stopped || !video.current) { stream.getTracks().forEach((t) => t.stop()); return; }
        video.current.srcObject = stream;
        await video.current.play();
        const detector = new (detectorClass()!)({ formats: ["qr_code"] });
        const look = async () => {
          if (stopped || !video.current) return;
          const seen = await detector.detect(video.current).catch(() => []);
          const code = seen.map((x) => cleanCode(x.rawValue)).find(isCode);
          if (code && !stopped) { onCode(code); return; }
          timer = setTimeout(() => void look(), 250);
        };
        void look();
      } catch { if (!stopped) setError("The camera isn’t available. Type the code instead."); }
    };
    void start();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [onCode]);
  return <div className="stack" style={{ gap: 8 }}>{error ? <ErrorNote message={error} /> : <video ref={video} className="scanner" muted playsInline aria-label="Camera view" />}<button type="button" className="btn quiet" onClick={onClose}>Close the camera</button></div>;
}
export function Handover() {
  const client = useRecovery();
  const when = useWhen();
  const { busy, error, run } = useAction();
  const [done, setDone] = useState<Handed | null>(null);
  const [code, setCode] = useState("");
  const [preview, setPreview] = useState<HandoverPreview | null>(null);
  const [checked, setChecked] = useState(false);
  const [scanning, setScanning] = useState(false);
  const canScan = useSyncExternalStore(never, () => !!detectorClass() && !!navigator.mediaDevices, () => false);
  const ready = useLoad(allPickups).data;
  // Another code is another person, so nothing confirmed for the last one may carry over.
  const enter = useCallback((value: string) => { setCode(value); setPreview(null); setChecked(false); }, []);
  const check = useCallback((value: string) => run(async () => { setDone(null); setPreview(await client.previewHandover(value)); }), [client, run]);
  const scanned = useCallback((value: string) => { enter(value); setScanning(false); void check(value); }, [enter, check]);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    if (!preview) { void check(code); return; }
    if (!checked) return;
    void run(async () => {
      try { setDone(await client.handover(code)); enter(""); } catch (err) { setPreview(null); setChecked(false); throw err; }
    });
  };
  return (
    <>
      <h1>Hand over an item</h1>
      <Facts items={[[ready?.length, "Ready for pickup"], ["1×", "Each pass works once"], ["10 min", "Until a pass expires"]]} />
      {done && <div className="note good form" role="status"><Icon name="check" /><p><strong>{done.itemName}</strong> was returned {when(done.at)}. The pass can’t be used again.</p></div>}
      <form className="card stack form" onSubmit={submit}>
        {scanning ? <Scanner onCode={scanned} onClose={() => setScanning(false)} /> : canScan && <button type="button" className="btn plain" onClick={() => setScanning(true)}><Icon name="camera" />Scan the student’s pass</button>}
        <label className="field">Pickup code<small>{isCode(cleanCode(code)) ? "The code is complete." : "Scan it, or type the 64 characters shown under “Staff can’t scan it?”"}</small><textarea className="input" rows={3} value={code} disabled={busy} onChange={(e) => enter(e.target.value)} required autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
        {preview && (
          <section className="stack" role="status" aria-label="What this pass releases">
            <div className="row"><ItemPicture category={preview.item.category} size={56} /><div><h2>{preview.item.description}</h2><p className="mute small">{[preview.item.reference, preview.item.color].filter(Boolean).join(", ")}</p></div></div>
            <p>Kept at: <strong>{preview.keptAt ?? "not recorded"}</strong></p>
            <p style={{ overflowWrap: "anywhere" }}>Collecting: <strong>{preview.email ?? "no email on this account"}</strong></p>
          </section>
        )}
        {preview && <label className="check"><input type="checkbox" required checked={checked} onChange={(e) => setChecked(e.target.checked)} /><span style={{ overflowWrap: "anywhere" }}>I checked this person’s ID, and it belongs to {preview.email ?? "the student who made the claim"}.</span></label>}
        <button className="btn" disabled={busy} style={{ alignSelf: "flex-start" }}>{busy ? (preview ? "Saving…" : "Checking…") : preview ? "Confirm handover" : "Check the code"}</button>
      </form>
      {error && <div className="form"><ErrorNote message={error.message} /></div>}
      {!!ready?.length && <section className="queue form"><h2>Waiting for pickup</h2>{ready.map((c) => <QueueRow key={c.id} c={c} />)}</section>}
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
      {error && <ErrorNote message={error.code === "NOT_IMPLEMENTED" ? "A campus-wide history isn’t connected yet. Open a claim to see the history of its case." : error.message} retry={error.code === "NOT_IMPLEMENTED" ? undefined : reload} />}
      {!data && !error && <Loading />}
      {data?.length === 0 && <p>Nothing has happened yet.</p>}
      {!!data?.length && <ul className="list">{data.map((e) => <li key={e.id}><div className="grow"><strong>{e.text}</strong><p className="mute small">{e.itemName}</p></div><span className="mute small">{when(e.at)}</span></li>)}</ul>}
    </>
  );
}

/* ---------- Analytics ---------- */
const RANGES = [["7", "Last 7 days", 7], ["30", "Last 30 days", 30], ["all", "All time", null]] as const;
/** Whole days on this computer's calendar, today included. A period of 24-hour blocks would start in the middle of a day. */
function startOfPeriod(days: number, now: number): Date {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days + 1);
}
export function AnalyticsPage() {
  const { demo } = useRecovery();
  const [range, setRange] = useState<(typeof RANGES)[number][0]>("30");
  const [now] = useState(() => Date.now());
  const days = RANGES.find((r) => r[0] === range)![2];
  const from = days === null ? null : startOfPeriod(days, now).toISOString();
  const { data, error, reload } = useLoad(useCallback((c: RecoveryClient) => c.period(from), [from]));
  const { data: totals } = useLoad(allTotals);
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
      {!data && !error && <Loading />}
      {data && (
        <>
          <Facts items={[[data.logged, "Items handed in"], [data.returned, "Returned to their owner"], [span(data.medianHours), "Median time from intake to pickup"]]} />
          <p>The desk took in <strong>{data.logged}</strong> {data.logged === 1 ? "item" : "items"} and returned <strong>{data.returned}</strong> {since}. A returned item counts on the day it went back, even if it came in earlier.</p>
          {totals && <section className="stack" style={{ gap: 12 }}><h2>All time, whole campus</h2><Facts items={[[totals.openReports, "Open reports"], [totals.pendingClaims, "Claims to review"], [totals.awaitingPickup, "Waiting for pickup"], [totals.recoveries, "Items returned"], [span(totalHours(totals.medianRecoverySeconds)), "Median time from report to pickup"]]} /></section>}
          <section className="card" style={{ maxWidth: 760 }}>
            <h2>Where most items are found</h2><p className="mute small">Items handed in {since}{data.placeUnknown > 0 && `. ${data.placeUnknown} more without a recorded place`}</p>
            {data.places.length ? <Bars rows={data.places} /> : <p className="mute" style={{ marginTop: 12 }}>No places recorded in this period.</p>}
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
        <p>Students make the pass on their own phone. It works once and expires after 10 minutes. Staff check who the person is before handing anything over.</p>
      </section>
      {demo ? (
        <section className="card form stack" style={{ alignItems: "flex-start" }}>
          <div><h2>Demo data</h2><p>Everything here is made up and stays in this browser.</p></div>
          <button type="button" className="btn" onClick={() => { resetDemo(); setReset(true); }}>Start the demo over</button>
          {reset && <p role="status">Demo data reset.</p>}
        </section>
      ) : <section className="card form stack" style={{ alignItems: "flex-start" }}><h2>Account</h2><OnceForm action={signOut}><SendButton busy="Signing out…">Sign out</SendButton></OnceForm></section>}
    </>
  );
}
