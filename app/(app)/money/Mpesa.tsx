import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { Money } from "@/components/Shell";
import { fmtDateTime } from "@/lib/format";
import { billRefKind, mpesaConfig } from "@/lib/mpesa";
import type { Me } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";
import { ignoreMpesa, matchMpesa } from "./actions";

/**
 * M-Pesa Paybill payments that Safaricom confirmed (Kenya branch). Payments with an invoice number or a
 * known customer phone as account number are recorded by themselves; the rest wait here for the owner.
 */
export async function Mpesa({ me, all }: { me: Me; all: boolean }) {
  const sb = await supabaseServer();
  const b = me.branch.id;
  const on = !!mpesaConfig(process.env);
  const owner = me.role === "owner";
  let q = sb.from("mpesa_transactions").select("*, customers(name), invoices(number), customer_payments(number)")
    .eq("branch_id", b).order("received_at", { ascending: false }).limit(100);
  if (!all) q = q.eq("status", "unmatched");
  const [{ data: rows, error }, { data: custs }] = await Promise.all([
    q,
    owner ? sb.from("customers").select("id, name, phone").eq("branch_id", b).eq("is_walk_in", false).eq("is_active", true).order("name") : { data: [] },
  ]);
  if (error) return <div className="notice warn">M-Pesa payments could not be loaded: {error.message}</div>;
  const list = rows ?? [];
  return (
    <>
      {!on && (
        <div className="notice info">
          <b>M-Pesa: off.</b> When Henix has its Paybill and Daraja app keys, the developer switches it on
          (MPESA_ENABLED) and registers the callback once. Then every Paybill payment shows here by itself.
        </div>
      )}
      <div className="card">
        <p className="small muted" style={{ marginTop: 0 }}>
          Customers pay to the Paybill with the <b>invoice number</b> (INV-…) or <b>their phone number</b> as account number.
          Those are recorded by themselves. The ones below need you: choose who paid, or put them aside with a reason.
        </p>
        <div className="row" style={{ gap: 6 }}>
          <Link className={`btn small ${all ? "secondary" : ""}`} href="/money?tab=mpesa">To match</Link>
          <Link className={`btn small ${all ? "" : "secondary"}`} href="/money?tab=mpesa&all=1">All (last 100)</Link>
        </div>
      </div>
      {list.length === 0 && <div className="card"><p className="muted">{all ? "No M-Pesa payments yet." : "Nothing to match."}</p></div>}
      {list.map((x) => {
        const hint = billRefKind(x.bill_ref);
        return (
          <div className="card" key={x.id}>
            <div className="row between">
              <div>
                <b><Money minor={x.amount_minor} currency={x.currency} /></b> · <span className="small">{x.trans_id}</span>
                <div className="small muted">{x.trans_time ? fmtDateTime(x.trans_time) : fmtDateTime(x.received_at)} · {x.first_name ?? "?"} · {x.msisdn_masked ?? ""}</div>
                <div className="small">Account number: <b>{x.bill_ref ?? "(empty)"}</b>{hint.kind !== "none" && <span className="muted"> ({hint.kind === "invoice" ? "looks like an invoice" : "looks like a phone"})</span>}</div>
                {x.note && <div className="small muted">{x.note}</div>}
              </div>
              <div className="right">
                {x.status === "matched" && <span className="badge ok">Recorded {x.customer_payments?.number}</span>}
                {x.status === "ignored" && <span className="badge warn">Put aside</span>}
                {x.status === "unmatched" && <span className="badge bad">To match</span>}
                {x.status === "matched" && <div className="small">{x.customers?.name}{x.invoices?.number ? ` · ${x.invoices.number}` : " · on account"}</div>}
              </div>
            </div>
            {owner && x.status === "unmatched" && (
              <details style={{ marginTop: 8 }}><summary className="small">Match</summary>
                <form action={matchMpesa} style={{ marginTop: 8 }}>
                  <input type="hidden" name="tx_id" value={x.id} />
                  <div className="form-grid">
                    <div className="field"><label>Customer</label>
                      <select name="customer_id" required defaultValue={x.customer_id ?? ""}>
                        <option value="" disabled>Choose…</option>
                        {(custs ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ""}</option>)}
                      </select></div>
                    <div className="field"><label>Invoice number (empty = on account)</label><input name="invoice_no" placeholder="INV-…" /></div>
                  </div>
                  <SubmitButton className="btn small">Record payment</SubmitButton>
                </form>
                <form action={ignoreMpesa} style={{ marginTop: 10 }}>
                  <input type="hidden" name="tx_id" value={x.id} />
                  <div className="field"><label>Or put aside: reason</label><input name="note" required placeholder="Not for Henix, refunded by Safaricom…" /></div>
                  <SubmitButton className="btn small secondary">Put aside</SubmitButton>
                </form>
              </details>
            )}
            {owner && x.status === "ignored" && (
              <form action={ignoreMpesa} style={{ marginTop: 8 }}>
                <input type="hidden" name="tx_id" value={x.id} /><input type="hidden" name="ignore" value="0" />
                <SubmitButton className="btn small secondary">Back to match</SubmitButton>
              </form>
            )}
          </div>
        );
      })}
    </>
  );
}
