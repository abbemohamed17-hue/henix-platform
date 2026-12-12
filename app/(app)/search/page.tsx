import Link from "next/link";
import { Shell } from "@/components/Shell";
import { one, type SP } from "@/lib/flash";
import { fmtDate } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { methodWithRef } from "@/lib/payments";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

/** One search box for the whole branch: orders, customers and products. RLS decides what each login sees. */
export default async function SearchPage({ searchParams }: { searchParams: SP }) {
  const c = await ctx();
  const sp = await searchParams;
  const q = (one(sp.q) || "").trim().slice(0, 60);
  const safe = q.replace(/[%,()\\_]/g, "");
  const sb = await supabaseServer();
  const b = c.me.branch.id;
  const [orders, customers, products, payments] = safe ? await Promise.all([
    sb.from("orders").select("id, number, status, ordered_at, customers(name)").eq("branch_id", b).ilike("number", `%${safe}%`).order("ordered_at", { ascending: false }).limit(10),
    sb.from("customer_balances").select("customer_id, name, phone").eq("branch_id", b).or(`name.ilike.%${safe}%,phone.ilike.%${safe}%`).limit(10),
    sb.from("products").select("id, name").ilike("name", `%${safe}%`).limit(10),
    // payments by number or transaction reference (EVC Plus, Zaad, eDahab, M-Pesa, bank); RLS hides them from other roles
    sb.from("customer_payments").select("id, number, reference, method, amount_minor, currency, paid_on, customer_id, customers(name)")
      .eq("branch_id", b).or(`number.ilike.%${safe}%,reference.ilike.%${safe.replace(/[\s"]/g, "")}%,reference.ilike.%${safe.replace(/"/g, "")}%`)
      .order("paid_on", { ascending: false }).limit(10),
  ]) : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }];
  const none = safe && !orders.data?.length && !customers.data?.length && !products.data?.length && !payments.data?.length;
  return (
    <Shell ctx={c} title="Search">
      <form className="card row" role="search">
        <input name="q" defaultValue={q} placeholder="Order number, customer name or phone, product, payment code" autoFocus style={{ flex: 1 }} />
        <button className="btn" type="submit">Search</button>
      </form>
      {none && <p className="muted">Nothing found for “{q}”.</p>}
      {!!orders.data?.length && <div className="panel"><div className="panel-head"><b>Orders</b></div>
        {orders.data.map((o) => <Link key={o.id} className="result" href={`/orders/${o.id}`}><b>{o.number}</b><span className="muted">{(o.customers as unknown as { name: string } | null)?.name} · {o.status} · {fmtDate(o.ordered_at)}</span></Link>)}</div>}
      {!!customers.data?.length && <div className="panel"><div className="panel-head"><b>Customers</b></div>
        {customers.data.map((x) => <Link key={x.customer_id} className="result" href={`/customers/${x.customer_id}`}><b>{x.name}</b><span className="muted">{x.phone}</span></Link>)}</div>}
      {!!payments.data?.length && <div className="panel"><div className="panel-head"><b>Payments</b></div>
        {payments.data.map((p) => <Link key={p.id} className="result" href={`/customers/${p.customer_id}`}><b>{p.number}</b><span className="muted">{(p.customers as unknown as { name: string } | null)?.name} · {methodWithRef(p.method, p.reference)} · {formatMinor(p.amount_minor, p.currency)} · {fmtDate(p.paid_on)}</span></Link>)}</div>}
      {!!products.data?.length && <div className="panel"><div className="panel-head"><b>Products</b></div>
        {products.data.map((p) => <Link key={p.id} className="result" href={`/p/${p.id}`}><b>{p.name}</b></Link>)}</div>}
    </Shell>
  );
}
