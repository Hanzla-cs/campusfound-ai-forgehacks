import Link from "next/link";
import type { ReactNode } from "react";
import { STAGES, tagNumber, type Location, type Stage } from "@/features/recovery/client";
import { Category, CLOCK_SLACK_MS, EARLIEST_ITEM_YEAR } from "@/types/contracts";

type CategoryName = (typeof Category.options)[number];
export const CATEGORY_LABEL: Record<CategoryName, string> = {
  electronics: "Electronics", bags: "Bag", wallets: "Wallet", keys: "Keys", clothing: "Clothing", stationery: "Stationery", bottles: "Bottle", other: "Something else",
};
const STAGE_LABEL: Record<Stage, string> = { reported: "Reported", match: "Match", review: "Review", ready: "Ready", returned: "Returned" };

const ICONS = {
  home: <path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" />,
  list: <path d="M4 6h16M4 12h16M4 18h10" />,
  activity: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  person: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-9 16-9 16 0" /></>,
  back: <path d="M15 5l-7 7 7 7" />,
  next: <path d="M9 5l7 7-7 7" />,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  check: <path d="M5 12l5 5 9-10" />,
  camera: <><path d="M4 8h4l2-3h4l2 3h4v11H4z" /><circle cx="12" cy="13" r="3" /></>,
  people: <><circle cx="9" cy="8" r="3.5" /><path d="M3 20c0-8 12-8 12 0M16 5a3.5 3.5 0 0 1 0 7M18 14c2 1 3 3 3 6" /></>,
  eye: <><path d="M2 12c5-8 15-8 20 0-5 8-15 8-20 0z" /><circle cx="12" cy="12" r="3" /></>,
  eyeOff: <><path d="M2 12c5-8 15-8 20 0-5 8-15 8-20 0z" /><circle cx="12" cy="12" r="3" /><path d="M4 20L20 4" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3.5 7l8.5 6 8.5-6" /></>,
  search: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5L21 21" /></>,
  shield: <><path d="M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>,
  box: <><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" /><path d="M4 7.5l8 4.5 8-4.5M12 12v9" /></>,
  pin: <><path d="M12 21c5-5.5 7-8.5 7-11.5a7 7 0 0 0-14 0C5 12.5 7 15.5 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  arrow: <path d="M4 12h16M14 6l6 6-6 6" />,
  phone: <><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></>,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6M12 16.5v.5" /></>,
};
export function Icon({ name, size = 22 }: { name: keyof typeof ICONS; size?: number }) {
  return <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>{ICONS[name]}</svg>;
}

const DARK = "#2A3350", SOFT = "#8A93B2";
const PICTURES: Record<CategoryName, ReactNode> = {
  bags: <><path d="M22 20c0-14 20-14 20 0" fill="none" stroke={DARK} strokeWidth="4" /><rect x="12" y="16" width="40" height="42" rx="13" fill={DARK} /><path d="M20 28h24" stroke={SOFT} strokeWidth="3" strokeLinecap="round" /><rect x="18" y="36" width="28" height="17" rx="5" fill={SOFT} /><path d="M18 42h28" stroke={DARK} strokeWidth="2" /><rect x="29" y="40" width="6" height="6" rx="2" fill="#fff" /></>,
  // A charging plug: phones, laptops and headphones are all electronics, so no single one of them is drawn.
  electronics: <><path d="M23 8v13M41 8v13" stroke={DARK} strokeWidth="6" strokeLinecap="round" /><path d="M13 20h38v9c0 9-8 16-19 16s-19-7-19-16z" fill={DARK} /><path d="M32 45v5c0 5 4 7 9 7h11" fill="none" stroke={DARK} strokeWidth="5" strokeLinecap="round" /><path d="M34 23l-8 10h6l-2 8 8-10h-6z" fill={SOFT} /></>,
  wallets: <><rect x="8" y="17" width="48" height="33" rx="6" fill={DARK} /><path d="M8 26h48" stroke={SOFT} strokeWidth="3" /><rect x="38" y="31" width="18" height="11" rx="4" fill={SOFT} /><circle cx="45" cy="36.5" r="2" fill="#fff" /></>,
  keys: <><circle cx="22" cy="22" r="12" fill="none" stroke={DARK} strokeWidth="6" /><path d="M31 31l22 22M44 44l6-6M50 50l5-5" stroke={DARK} strokeWidth="6" strokeLinecap="round" /></>,
  clothing: <><path d="M22 10l10 6 10-6 15 11-7 11-6-4v27H20V28l-6 4-7-11z" fill={DARK} /><path d="M32 16v39" stroke={SOFT} strokeWidth="3" /></>,
  stationery: <><rect x="14" y="8" width="36" height="48" rx="4" fill={DARK} /><rect x="22" y="17" width="20" height="10" rx="2" fill={SOFT} /><path d="M20 8v48" stroke={SOFT} strokeWidth="2" /></>,
  bottles: <><rect x="25" y="5" width="14" height="10" rx="3" fill={DARK} /><path d="M20 24c0-6 4-9 12-9s12 3 12 9v29a6 6 0 0 1-6 6H26a6 6 0 0 1-6-6z" fill={DARK} /><rect x="20" y="32" width="24" height="12" fill={SOFT} /></>,
  other: <><path d="M8 22l24-11 24 11v25L32 58 8 47z" fill={DARK} /><path d="M8 22l24 11 24-11M32 33v25" fill="none" stroke={SOFT} strokeWidth="3" /></>,
};
/** A picture of the kind of item, never the real photo: photos can give away what only the owner knows. */
export function ItemPicture({ category, size }: { category: CategoryName; size: number }) {
  return <svg aria-hidden width={size} height={size} viewBox="0 0 64 64" style={{ flexShrink: 0 }}>{PICTURES[category]}</svg>;
}

export function Brand({ href }: { href: string }) {
  return (
    <Link href={href} className="brand">
      <svg aria-hidden width="22" height="28" viewBox="0 0 22 28"><path d="M6 0h10l6 6v22H0V6z" fill="var(--violet)" /><circle cx="11" cy="8" r="3" fill="#fff" /><path d="M6 19l4 4 7-8" fill="none" stroke="#fff" strokeWidth="2.6" /></svg>
      CampusFound
    </Link>
  );
}

export function Progress({ stage }: { stage: Stage }) {
  const now = STAGES.indexOf(stage);
  return (
    <ol className="progress" aria-label="Progress">
      {STAGES.map((s, i) => (
        <li key={s} className={i < now ? "done" : i === now ? "now" : "next"} aria-current={i === now ? "step" : undefined}><b />{STAGE_LABEL[s]}</li>
      ))}
    </ol>
  );
}

export function TagString() {
  return <svg aria-hidden className="tag-string" width="90" height="56" viewBox="0 0 90 56"><path d="M45 55C40 34 20 22 30 8s34-4 28 12-11 22-13 35" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" /></svg>;
}
/** The plain tag shape: string, hole, body and an optional tear-off stub. */
export function TagShape({ stage = "reported", stub, torn, children }: { stage?: Stage; stub?: ReactNode; torn?: boolean; children: ReactNode }) {
  return (
    <div className="tag-wrap">
      <TagString />
      <div className={torn ? "tag torn" : "tag"} data-stage={stage}>
        <span className="tag-hole" />
        <div className="tag-body">{children}</div>
        {stub && <><div className="tag-cut"><i /></div><div className="tag-stub">{stub}</div></>}
      </div>
    </div>
  );
}
export function ItemTag({ id, name, category, stage, detail, stub, torn }: { id: string; name: string; category: CategoryName; stage: Stage; detail: ReactNode; stub?: ReactNode; torn?: boolean }) {
  return (
    <TagShape stage={stage} stub={stub} torn={torn}>
      <div className="tag-top"><span className="code" style={{ fontSize: 88 }}><span className="sr-only">Tag </span>{tagNumber(id)}</span><ItemPicture category={category} size={88} /></div>
      <p className="tag-name clamp">{name}</p>
      <p className="small">{detail}</p>
      <Progress stage={stage} />
    </TagShape>
  );
}

export function Reasons({ items }: { items: string[] }) {
  return <ul className="why">{items.map((r) => <li key={r}><Icon name="check" size={18} />{r}</li>)}</ul>;
}
export function ErrorNote({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="note bad" role="alert">
      <Icon name="alert" />
      <div className="grow"><p>{message}</p>{retry && <button type="button" className="btn quiet" style={{ padding: 0, minHeight: 44, color: "inherit", textDecoration: "underline" }} onClick={retry}>Try again</button>}</div>
    </div>
  );
}
export const Loading = () => <p className="mute" role="status">Loading…</p>;

export function when(iso: string, clock24 = false): string {
  const d = new Date(iso), today = new Date();
  const time = d.toLocaleTimeString(clock24 ? "en-GB" : "en-US", { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date(today).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `today at ${time}`;
  if (days === 1) return `yesterday at ${time}`;
  return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })} at ${time}`;
}
export function waited(iso: string): string {
  const min = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (min < 60) return `Waiting ${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `Waiting ${h} h` : `Waiting ${Math.round(h / 24)} days`;
}

/** Category, color, place and time: the same questions for a lost report and a found item. */
export function ItemFields({ locations, whatLabel, whereLabel, whenLabel }: { locations: Location[]; whatLabel: string; whereLabel: string; whenLabel: string }) {
  return (
    <>
      <label className="field">{whatLabel}<input className="input" name="description" required minLength={3} maxLength={500} placeholder="Black Herschel backpack with leather straps" autoComplete="off" /></label>
      <label className="field">Type<select className="input" name="category" required defaultValue=""><option value="" disabled>Choose a type</option>{Category.options.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></label>
      <label className="field">Color<input className="input" name="color" maxLength={50} placeholder="Black" autoComplete="off" /></label>
      {locations.length > 0 && <label className="field">{whereLabel}<select className="input" name="locationId" defaultValue=""><option value="">Not sure</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
      {/* A four-digit limit makes the browser stop at four year digits and move on to the time by itself. */}
      <label className="field">{whenLabel}<input className="input" name="occurredAt" type="datetime-local" required max="9999-12-31T23:59" /></label>
    </>
  );
}
/** The database refuses a loss older than this. */
export const REPORT_DAYS = 60;
export function readItemFields(form: FormData, maxDays?: number) {
  const typed = String(form.get("occurredAt"));
  const at = new Date(/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(typed) ? typed : NaN);
  if (Number.isNaN(at.getTime()) || at.getFullYear() < EARLIEST_ITEM_YEAR) throw new Error("Enter the date with a four-digit year, like 2026, and the time.");
  // JavaScript reads February 30 as March 2. Written out again, the date must still be the one that was typed.
  const two = (n: number) => String(n).padStart(2, "0");
  if (`${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}` !== typed.slice(0, 16)) throw new Error("That date or time doesn’t exist. Check it and try again.");
  if (at.getTime() > Date.now() + CLOCK_SLACK_MS) throw new Error("The time can’t be in the future.");
  if (maxDays && at.getTime() < Date.now() - maxDays * 86_400_000) throw new Error(`Reports cover the last ${maxDays} days. For something lost earlier, ask at the campus desk.`);
  return {
    description: String(form.get("description")).trim(),
    category: Category.parse(form.get("category")),
    color: String(form.get("color") ?? "").trim() || null,
    locationId: String(form.get("locationId") ?? "") || null,
    occurredAt: at.toISOString(),
  };
}
