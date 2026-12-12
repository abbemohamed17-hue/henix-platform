import Link from "next/link";
import { Flash, Shell } from "@/components/Shell";
import { SubmitButton } from "@/components/SubmitButton";
import { one, type SP } from "@/lib/flash";
import { appUrl, fmtDateTime } from "@/lib/format";
import { waLink } from "@/lib/phone";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { markAllSeen, setInboxStatus } from "./actions";

type Item = {
  id: string; kind: string; status: string; from_name: string | null; from_phone: string | null; from_email: string | null;
  subject: string | null; body: string | null; customer_id: string | null; order_id: string | null; created_at: string;
  orders: { number: string; status: string; note: string | null } | null;
};

const KIND: Record<string, [string, string, string]> = {
  order: ["📦", "Order", "ok"],
  signup: ["👋", "New customer", "ok"],
  page_request: ["🔗", "Page request", ""],
  enquiry: ["❓", "Question", "warn"],
  support: ["🛟", "Support", "bad"],
  email: ["✉️", "Email", ""],
};
const SHOW = { open: "To handle", done: "Done", all: "All" } as const;

/** Inbox: everything that comes in from outside, in one list. Owner sees email too; the sales clerk the rest. */
export default async function InboxPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  const { me } = c;
  const sp = await searchParams;
  const show = (one(sp.show) in SHOW ? one(sp.show) : "open") as keyof typeof SHOW;
  const kind = one(sp.kind) in KIND ? one(sp.kind) : "";
  const sb = await supabaseServer();
  let q = sb.from("inbox_items")
    .select("id, kind, status, from_name, from_phone, from_email, subject, body, customer_id, order_id, created_at, orders(number, status, note)")
    .eq("branch_id", me.branch.id).order("created_at", { ascending: false }).limit(200);
  if (show === "open") q = q.neq("status", "done");
  if (show === "done") q = q.eq("status", "done");
  if (kind) q = q.eq("kind", kind);
  const [{ data }, { count: unread }] = await Promise.all([
    q,
    sb.from("inbox_items").select("id", { count: "exact", head: true }).eq("branch_id", me.branch.id).eq("status", "new"),
  ]);
  const items = (data ?? []) as unknown as Item[];
  const here = `/inbox?show=${show}${kind ? `&kind=${kind}` : ""}`;
  const link = (s: string, k: string) => `/inbox?show=${s}${k ? `&kind=${k}` : ""}`;
  const isOwner = me.role === "owner";
  const hook = `${appUrl()}/api/inbox/email?branch=${me.branch.code.toLowerCase()}`;
  const hookReady = Boolean(process.env.INBOX_WEBHOOK_SECRET);

  return (
    <Shell ctx={c} title="Inbox" back="/">
      <Flash sp={sp} />
      <p className="muted">
        Every request from outside lands here: orders from the web shop and order links, new customers, people asking for their page,
        questions and complaints from the website{isOwner ? ", and email" : ""}. Orders close by themselves when you confirm or cancel them.
      </p>

      <div className="row" style={{ gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
        {(Object.keys(SHOW) as (keyof typeof SHOW)[]).map((s) => (
          <Link key={s} href={link(s, kind)} className={`chip ${show === s ? "on" : ""}`}>{SHOW[s]}</Link>
        ))}
        <span style={{ width: 12 }} />
        <Link href={link(show, "")} className={`chip ${kind === "" ? "on" : ""}`}>Everything</Link>
        {Object.entries(KIND).filter(([k]) => isOwner || k !== "email").map(([k, [icon, label]]) => (
          <Link key={k} href={link(show, k)} className={`chip ${kind === k ? "on" : ""}`}>{icon} {label}</Link>
        ))}
      </div>

      {(unread ?? 0) > 0 && (
        <form action={markAllSeen} style={{ margin: "6px 0 12px" }}>
          <SubmitButton className="btn small secondary">Mark all {unread} as read</SubmitButton>
        </form>
      )}

      {items.length === 0 && <div className="card muted">Nothing here. New requests show up at once, and the bell at the top counts them.</div>}

      {items.map((i) => {
        const [icon, label, cls] = KIND[i.kind] ?? ["•", i.kind, ""];
        const who = i.from_name ?? i.from_email ?? i.from_phone ?? "Someone";
        const body = i.kind === "order" ? i.orders?.note : i.body;
        const hello = `Hello ${i.from_name ?? ""}, this is Henix ${me.branch.name}. `;
        return (
          <div key={i.id} className="card" style={{ borderLeft: i.status === "new" ? "4px solid var(--accent, #1F5132)" : undefined }}>
            <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
              <span className={`badge ${cls}`}>{icon} {label}</span>
              <span className="small muted nowrap">
                {fmtDateTime(i.created_at)} · {i.status === "new" ? <b>New</b> : i.status === "open" ? "Read" : "Done"}
              </span>
            </div>
            <h3 style={{ margin: "8px 0 2px", fontWeight: i.status === "new" ? 700 : 600 }}>{i.subject ?? label}</h3>
            <div className="small">
              <b>{who}</b>
              {i.from_phone && <> · {i.from_phone}</>}
              {i.from_email && <> · {i.from_email}</>}
            </div>
            {body && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: "8px 0" }}>{body.length > 1500 ? `${body.slice(0, 1500)}…` : body}</p>}

            <div className="row" style={{ gap: 8, flexWrap: "wrap", marginTop: 8 }}>
              {i.order_id && <Link className="btn small" href={`/orders/${i.order_id}`}>Open order {i.orders?.number ?? ""}</Link>}
              {i.customer_id && <Link className="btn small secondary" href={`/customers/${i.customer_id}`}>Customer card</Link>}
              {i.from_phone && <a className="btn small secondary" href={waLink(i.from_phone, hello)} target="_blank" rel="noreferrer">Reply on WhatsApp</a>}
              {i.from_email && (
                <a className="btn small secondary"
                  href={`mailto:${i.from_email}?subject=${encodeURIComponent(`Re: ${i.subject ?? ""}`)}&body=${encodeURIComponent(hello)}`}>Reply by email</a>
              )}
              {i.status !== "done" ? (
                <form action={setInboxStatus}>
                  <input type="hidden" name="item_id" value={i.id} /><input type="hidden" name="status" value="done" /><input type="hidden" name="return" value={here} />
                  <SubmitButton className="btn small accent">✓ Done</SubmitButton>
                </form>
              ) : (
                <form action={setInboxStatus}>
                  <input type="hidden" name="item_id" value={i.id} /><input type="hidden" name="status" value="open" /><input type="hidden" name="return" value={here} />
                  <SubmitButton className="btn small secondary">Open again</SubmitButton>
                </form>
              )}
              {i.status === "new" && (
                <form action={setInboxStatus}>
                  <input type="hidden" name="item_id" value={i.id} /><input type="hidden" name="status" value="open" /><input type="hidden" name="return" value={here} />
                  <SubmitButton className="btn small secondary">Mark read</SubmitButton>
                </form>
              )}
            </div>
          </div>
        );
      })}

      {isOwner && (
        <details className="card" style={{ marginTop: 16 }}>
          <summary><b>✉️ Connect your email and the contact form</b> {hookReady ? <span className="badge ok">Email ready</span> : <span className="badge warn">Email not connected yet</span>}</summary>
          <div style={{ marginTop: 10 }}>
            <p><b>Contact form.</b> Already on: customers write to you from the website (<Link href="/feeds">/feeds</Link>) and from the web shop.
              Questions land here as ❓, complaints as 🛟.</p>
            <p><b>Email.</b> Forward the branch mailbox (for example info@ or sales@) to this inbox. Any mail service that can call a
              web address for each new email works (Cloudflare Email Routing, Postmark, SendGrid, Mailgun, Zapier or Make).</p>
            <ol className="small">
              <li>Address for new emails: <code style={{ overflowWrap: "anywhere" }}>{hook}</code></li>
              <li>The service must send the secret key in the header <code>x-inbox-key</code> (or add <code>&amp;key=…</code> to the address).
                The key is set once in Vercel as <code>INBOX_WEBHOOK_SECRET</code>. It is never shown here.</li>
              <li>Each email shows up here as ✉️, only for the owner. The same email sent twice is stored once.</li>
            </ol>
            <p className="small muted">Replies go from your own mail app (the Reply by email button opens it), so customers keep seeing your real address.</p>
          </div>
        </details>
      )}
    </Shell>
  );
}
