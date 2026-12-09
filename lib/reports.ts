import "server-only";
import type { DictKey, T } from "./i18n";
import { supabaseServer } from "./supabase/server";

export const REPORTS = ["by_day", "by_product", "by_staff", "by_channel", "balances", "stock_value", "expenses"] as const;
export type ReportId = (typeof REPORTS)[number];

export type Col = { key: string; label: DictKey; money?: boolean; num?: boolean };
export type Report = { title: DictKey; cols: Col[]; rows: Record<string, string | number>[]; currency: string };

type Row = Record<string, unknown>;

function group(rows: Row[], key: (r: Row) => string, label: (r: Row) => Record<string, string | number>) {
  const m = new Map<string, Record<string, string | number>>();
  for (const r of rows) {
    const k = key(r);
    const cur = m.get(k) ?? { ...label(r), orders: 0, bags: 0, total_minor: 0 };
    cur.orders = Number(cur.orders) + Number(r.orders ?? 0);
    cur.bags = Number(cur.bags) + Number(r.bags ?? 0);
    cur.total_minor = Number(cur.total_minor) + Number(r.total_minor ?? 0);
    m.set(k, cur);
  }
  return [...m.values()].sort((a, b) => Number(b.total_minor) - Number(a.total_minor));
}

const SALES_COLS: Col[] = [
  { key: "orders", label: "reports.orders", num: true },
  { key: "bags", label: "common.bags", num: true },
  { key: "total_minor", label: "overview.sales", money: true },
];

export async function getReport(id: ReportId, branchId: string, currency: string, from: string, to: string, t: T): Promise<Report> {
  const sb = await supabaseServer();
  const range = <Q extends { gte: (c: string, v: string) => Q; lte: (c: string, v: string) => Q }>(q: Q, col = "day") => q.gte(col, from).lte(col, to);

  switch (id) {
    case "by_day": {
      const { data } = await range(sb.from("sales_by_day").select("*").eq("branch_id", branchId)).order("day");
      return { title: "reports.by_day", currency, cols: [{ key: "day", label: "common.date" }, ...SALES_COLS], rows: (data ?? []).map((r) => ({ day: r.day, orders: r.orders, bags: r.bags, total_minor: Number(r.total_minor) })) };
    }
    case "by_product": {
      const { data } = await range(sb.from("sales_by_product").select("*").eq("branch_id", branchId));
      return { title: "reports.by_product", currency, cols: [{ key: "product", label: "common.product" }, { key: "bags", label: "common.bags", num: true }, { key: "total_minor", label: "overview.sales", money: true }],
        rows: group(data ?? [], (r) => String(r.product_id), (r) => ({ product: String(r.product_name) })) };
    }
    case "by_staff": {
      const { data } = await range(sb.from("sales_by_staff").select("*").eq("branch_id", branchId));
      return { title: "reports.by_staff", currency, cols: [{ key: "staff_no", label: "staff.number" }, { key: "staff", label: "common.name" }, ...SALES_COLS],
        rows: group(data ?? [], (r) => String(r.sold_by_staff_id), (r) => ({ staff_no: String(r.staff_no), staff: String(r.staff_name) })) };
    }
    case "by_channel": {
      const { data } = await range(sb.from("sales_by_channel").select("*").eq("branch_id", branchId));
      return { title: "reports.by_channel", currency, cols: [{ key: "channel", label: "orders.channel" }, ...SALES_COLS],
        rows: group(data ?? [], (r) => String(r.channel), (r) => ({ channel: t(`channel.${r.channel}` as DictKey) })) };
    }
    case "balances": {
      const { data } = await sb.from("customer_balances").select("*").eq("branch_id", branchId).order("balance_minor", { ascending: false });
      return { title: "reports.balances", currency, cols: [{ key: "name", label: "common.name" }, { key: "phone", label: "common.phone" },
        { key: "invoiced_minor", label: "money.invoices", money: true }, { key: "paid_minor", label: "money.payments", money: true }, { key: "balance_minor", label: "customers.balance", money: true }],
        rows: (data ?? []).filter((r) => Number(r.invoiced_minor) > 0 || Number(r.paid_minor) > 0)
          .map((r) => ({ name: r.name, phone: r.phone ?? "", invoiced_minor: Number(r.invoiced_minor), paid_minor: Number(r.paid_minor), balance_minor: Number(r.balance_minor) })) };
    }
    case "stock_value": {
      const { data } = await sb.from("stock_value").select("*").eq("branch_id", branchId).order("product_name");
      return { title: "reports.stock_value", currency, cols: [{ key: "product", label: "common.product" }, { key: "bags", label: "common.bags", num: true }, { key: "value_minor", label: "reports.value", money: true }],
        rows: (data ?? []).filter((r) => r.bags !== 0).map((r) => ({ product: r.product_name, bags: r.bags, value_minor: Number(r.value_minor) })) };
    }
    case "expenses": {
      // per day inside from..to (expenses_by_day: same access as expenses_by_category), summed per month and category
      const { data } = await range(sb.from("expenses_by_day").select("*").eq("branch_id", branchId)).order("day");
      const m = new Map<string, { month: string; category: string; total_minor: number }>();
      for (const r of data ?? []) {
        const month = String(r.day).slice(0, 7), k = `${month}|${r.category}`;
        const cur = m.get(k) ?? { month, category: String(r.category), total_minor: 0 };
        cur.total_minor += Number(r.total_minor);
        m.set(k, cur);
      }
      return { title: "reports.expenses", currency, cols: [{ key: "month", label: "common.date" }, { key: "category", label: "money.category" }, { key: "total_minor", label: "money.expenses", money: true }],
        rows: [...m.values()] };
    }
  }
}

export function sumCol(r: Report, key: string) {
  return r.rows.reduce((a, x) => a + Number(x[key] ?? 0), 0);
}
