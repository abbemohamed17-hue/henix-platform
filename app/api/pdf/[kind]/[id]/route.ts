/* eslint-disable @typescript-eslint/no-explicit-any */
import { fmtDate, fmtDateTime } from "@/lib/format";
import { certificateSpec, type Certificate } from "@/lib/lab";
import { formatMinor, termsLabel } from "@/lib/money";
import { methodLabel } from "@/lib/payments";
import { debitCredit, KIND_LABEL, rowDetail, type StatementRow } from "@/lib/statement";
import { pdfResponse, renderDoc, type DocSpec } from "@/lib/pdf/doc";
import { branchBrand } from "@/lib/company-server";
import { getMe } from "@/lib/session";
import { verifyDoc } from "@/lib/sign";
import { group4 } from "@/lib/etims";
import QRCode from "qrcode";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// Invoice, till receipt, delivery note, quote and certificate of analysis PDFs. A logged-in user reads through RLS; a
// customer opening a signed WhatsApp link gets exactly the one document named in the link.
export async function GET(req: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params;
  if (kind === "certificate") {
    // staff only, through the database's branch check; customers use /c/<token>/certificate/<lot>
    if (!(await getMe())) return new Response("Unauthorized", { status: 401 });
    if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
    const { data, error } = await (await supabaseServer()).rpc("lot_certificate", { p_lot: id });
    if (error) return new Response("Not allowed", { status: 403 });
    if (!data) return new Response("Not found", { status: 404 });
    const cert = data as Certificate;
    const me = await getMe();
    return pdfResponse(await renderDoc({ ...certificateSpec(cert, fmtDate, me?.company.name), brand: me?.company }), `COA-${cert.lot_no}`, new URL(req.url).searchParams.get("download") === "1");
  }
  if (!["invoice", "receipt", "delivery-note", "quote", "statement"].includes(kind)) return new Response("Not found", { status: 404 });
  const u = new URL(req.url);
  if (kind === "statement") return statementPdf(id, u);
  const signed = verifyDoc(kind, id, u.searchParams.get("exp"), u.searchParams.get("sig"));
  if (!signed && !(await getMe())) return new Response("Unauthorized", { status: 401 });
  const sb = signed ? supabaseAdmin() : await supabaseServer();

  if (kind === "quote") {
    const { data: q } = await sb.from("quotes").select("*, customers(name, phone, location), branches(name)").eq("id", id).maybeSingle();
    if (!q) return new Response("Not found", { status: 404 });
    const { data: lines } = await sb.from("quote_lines").select("bags, unit_price_minor, currency, products(name)").eq("quote_id", id).order("created_at");
    const total = ((lines ?? []) as any[]).reduce((a, l) => a + l.bags * Number(l.unit_price_minor), 0);
    const brand = await branchBrand(sb, q.branch_id);
    const spec: DocSpec = {
      brand,
      title: `Quote${q.status === "cancelled" ? " - CANCELLED" : ""}`, number: q.number, branch: q.branches?.name ?? "",
      meta: [["Date", fmtDate(q.issued_on)], ["Valid until", fmtDate(q.valid_until)], ["Customer", q.customers?.name ?? ""],
        ["Phone", q.customers?.phone ?? ""], ...(q.note ? [["Note", q.note]] as [string, string][] : [])],
      columns: [{ label: "Product", width: 235 }, { label: "Bags", width: 60, align: "right" }, { label: "Price", width: 110, align: "right" }, { label: "Amount", width: 110, align: "right" }],
      rows: ((lines ?? []) as any[]).map((l) => [l.products?.name ?? "", String(l.bags), formatMinor(l.unit_price_minor, l.currency), formatMinor(l.bags * Number(l.unit_price_minor), l.currency)]),
      totals: [["Total", formatMinor(total, q.currency)]],
      footer: `Prices valid until the date above. Stock is reserved only when you order. ${brand.name}`,
    };
    return pdfResponse(await renderDoc(spec), q.number, u.searchParams.get("download") === "1");
  }

  if (kind === "delivery-note") {
    const { data: d } = await sb.from("dispatches").select("*, orders(number, customers(name, phone, location)), branches(name)").eq("id", id).maybeSingle();
    if (!d) return new Response("Not found", { status: 404 });
    const { data: lines } = await sb.from("dispatch_lines").select("bags, finished_lots(lot_no, batch_no, products(name, bag_size_kg))").eq("dispatch_id", id);
    const brand = await branchBrand(sb, d.branch_id);
    const spec: DocSpec = {
      brand,
      title: "Delivery note", number: d.number, branch: d.branches?.name ?? "",
      meta: [["Date", fmtDateTime(d.dispatched_at)], ["Order", d.orders?.number ?? ""], ["Customer", d.orders?.customers?.name ?? ""],
        ["Location", d.orders?.customers?.location ?? ""], ["Vehicle", d.vehicle_plate ?? ""], ["Driver", `${d.driver_name ?? ""} ${d.driver_phone ?? ""}`]],
      columns: [{ label: "Product", width: 220 }, { label: "Lot", width: 120 }, { label: "Batch", width: 80 }, { label: "Bags", width: 95, align: "right" }],
      rows: ((lines ?? []) as any[]).map((l) => [l.finished_lots?.products?.name ?? "", l.finished_lots?.lot_no ?? "", l.finished_lots?.batch_no ?? "", String(l.bags)]),
      totals: [["Total bags", String(((lines ?? []) as any[]).reduce((a, l) => a + l.bags, 0))]],
      footer: `Received in good order: ______________________   ${brand.name}`,
    };
    return pdfResponse(await renderDoc(spec), d.number, u.searchParams.get("download") === "1");
  }

  const { data: inv } = await sb.from("invoices").select("*, orders(number, channel, sold_by_staff_id), customers(name, phone, location), branches(name)").eq("id", id).maybeSingle();
  if (!inv) return new Response("Not found", { status: 404 });
  const [{ data: lines }, { data: pays }, { data: seller }, { data: adjs }, { data: etims }] = await Promise.all([
    sb.from("order_lines").select("bags, unit_price_minor, currency, products(name)").eq("order_id", inv.order_id).order("created_at"),
    sb.from("customer_payments").select("number, amount_minor, method, reference, paid_on").eq("invoice_id", id).order("created_at"),
    signed ? sb.from("staff").select("staff_no").eq("id", inv.orders?.sold_by_staff_id).maybeSingle()
      : sb.from("staff_names").select("staff_no").eq("id", inv.orders?.sold_by_staff_id).maybeSingle(),
    sb.from("invoice_adjustments").select("number, kind, amount_minor, reason").eq("invoice_id", id).order("created_at"),
    inv.currency === "KES"
      ? sb.from("etims_submissions").select("status, rcpt_no, total_rcpt_no, intrl_data, rcpt_sign, sdc_id, qr_data").eq("invoice_id", id).eq("status", "sent").maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  // KRA eTIMS receipt (Kenya): KRA invoice number, signature and the QR the buyer can check
  const kra = etims as any;
  const qr = kra?.qr_data ? {
    png: new Uint8Array(await QRCode.toBuffer(kra.qr_data, { type: "png", margin: 1, width: 240, errorCorrectionLevel: "M" })),
    lines: ["KRA eTIMS", `Invoice no. ${kra.rcpt_no}${kra.total_rcpt_no ? ` / ${kra.total_rcpt_no}` : ""}`,
      ...(kra.sdc_id ? [`SCU ID ${kra.sdc_id}`] : []), `Internal data ${group4(kra.intrl_data)}`, `Signature ${group4(kra.rcpt_sign)}`],
  } : undefined;
  const adj = (adjs ?? []) as any[];
  const total = Number(inv.total_minor) + adj.reduce((a, x) => a + Number(x.amount_minor), 0);
  const isVoid = adj.some((x) => x.kind === "void");
  const paid = (pays ?? []).reduce((a, p) => a + Number(p.amount_minor), 0);
  const isReceipt = kind === "receipt";
  const brand = await branchBrand(sb, inv.branch_id);
  const spec: DocSpec = {
    brand,
    title: `${isReceipt ? "Receipt" : "Invoice"}${isVoid ? " - CANCELLED" : ""}`, number: inv.number, branch: inv.branches?.name ?? "",
    meta: [["Date", fmtDate(inv.issued_on)], ["Order", inv.orders?.number ?? ""], ["Customer", inv.customers?.name ?? ""],
      ["Phone", inv.customers?.phone ?? ""], ["Sold by", seller?.staff_no ?? ""],
      ...(isReceipt ? [] : [["Payment", termsLabel(inv.terms_days)], ["Due date", fmtDate(inv.due_on ?? inv.issued_on)]] as [string, string][])],
    columns: [{ label: "Product", width: 235 }, { label: "Bags", width: 60, align: "right" }, { label: "Price", width: 110, align: "right" }, { label: "Amount", width: 110, align: "right" }],
    rows: ((lines ?? []) as any[]).map((l) => [l.products?.name ?? "", String(l.bags), formatMinor(l.unit_price_minor, l.currency), formatMinor(l.bags * Number(l.unit_price_minor), l.currency)]),
    totals: [
      ...(adj.length ? [["Original total", formatMinor(inv.total_minor, inv.currency)] as [string, string]] : []),
      ...adj.map((x) => [`${x.kind === "void" ? "Cancelled" : "Correction"} ${x.number}`, formatMinor(x.amount_minor, inv.currency)] as [string, string]),
      ["Total", formatMinor(total, inv.currency)],
      ...(pays ?? []).map((p) => [`${Number(p.amount_minor) < 0 ? "Refunded" : "Paid"} ${fmtDate(p.paid_on)} ${methodLabel(p.method)}${p.reference ? " " + p.reference : ""}`, formatMinor(p.amount_minor, inv.currency)] as [string, string]),
      [total - paid > 0 ? "Left to pay" : "Open", formatMinor(total - paid, inv.currency)],
    ],
    footer: qr ? `${brand.name} · tax invoice reported to KRA eTIMS` : `${brand.name} · internal document, not a tax invoice`,
    qr,
  };
  return pdfResponse(await renderDoc(spec), inv.number, u.searchParams.get("download") === "1");
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 3) + "..." : s);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// Customer statement: staff only (owner, sales clerk, accountant with customer balances), through
// customer_statement() which checks the branch and role. Never opened with a signed link.
async function statementPdf(customerId: string, u: URL) {
  if (!(await getMe())) return new Response("Unauthorized", { status: 401 });
  const from = u.searchParams.get("from"), to = u.searchParams.get("to");
  const sb = await supabaseServer();
  const [{ data: cust }, { data, error }] = await Promise.all([
    sb.from("customers").select("name, phone, location, branch_id, branches(name)").eq("id", customerId).maybeSingle(),
    sb.rpc("customer_statement", { p_customer: customerId, p_from: from && DAY.test(from) ? from : null, p_to: to && DAY.test(to) ? to : null }),
  ]);
  if (error || !cust || !data?.length) return new Response(error?.message.includes("not allowed") ? "Forbidden" : "Not found", { status: error?.message.includes("not allowed") ? 403 : 404 });
  const rows = data as StatementRow[];
  const open = rows[0], close = rows[rows.length - 1], cur = open.currency;
  const brand = await branchBrand(sb, cust.branch_id);
  const spec: DocSpec = {
    brand,
    title: "Statement", number: `${fmtDate(open.entry_date)} to ${fmtDate(close.entry_date)}`, branch: (cust.branches as any)?.name ?? "",
    meta: [["Customer", cust.name], ["Phone", cust.phone ?? ""], ["Location", cust.location ?? ""],
      ["Opening balance", formatMinor(open.balance_minor, cur)], ["Closing balance", formatMinor(close.balance_minor, cur)]],
    columns: [{ label: "Date", width: 62 }, { label: "Document", width: 118 }, { label: "Details", width: 125 },
      { label: "Debit", width: 70, align: "right" }, { label: "Credit", width: 70, align: "right" }, { label: "Balance", width: 70, align: "right" }],
    rows: [
      [fmtDate(open.entry_date), "", KIND_LABEL.opening, "", "", formatMinor(open.balance_minor, cur)],
      ...rows.slice(1, -1).map((r) => {
        const { debit, credit } = debitCredit(r);
        return [fmtDate(r.entry_date), cut(r.number ?? "", 21), cut([KIND_LABEL[r.kind] ?? r.kind, rowDetail(r)].filter(Boolean).join(": "), 25),
          debit ? formatMinor(debit, cur) : "", credit ? formatMinor(credit, cur) : "", formatMinor(r.balance_minor, cur)];
      }),
    ],
    totals: [["Closing balance", formatMinor(close.balance_minor, cur)]],
    footer: `Debit raises what you owe, credit lowers it. Questions? Contact ${brand.name}.`,
  };
  return pdfResponse(await renderDoc(spec), `Statement-${cust.name}-${close.entry_date}`.replace(/[^\w.-]+/g, "-"), u.searchParams.get("download") === "1");
}
