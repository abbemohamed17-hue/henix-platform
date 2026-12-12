"use server";
import { revalidatePath } from "next/cache";
import { back } from "@/lib/flash";
import { dbError } from "@/lib/i18n";
import { COMPLAINT_KINDS, COMPLAINT_STATUS } from "@/lib/lab";
import { ctx } from "@/lib/session";
import { supabaseServer } from "@/lib/supabase/server";

export async function addComplaint(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper", "sales_clerk"] });
  const customer = String(f.get("customer_id") ?? "");
  const lot = String(f.get("lot_id") ?? "");
  const kind = String(f.get("kind") ?? "");
  const to = `/complaints?customer=${encodeURIComponent(customer)}`;
  if (!(COMPLAINT_KINDS as readonly string[]).includes(kind)) back(to, "err", "Choose the kind of complaint.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("create_complaint", {
    p_customer: customer, p_product: String(f.get("product_id") ?? "") || null, p_lot: lot || null,
    p_kind: kind, p_note: String(f.get("note") ?? "").slice(0, 1000),
  });
  if (error) back(to, "err", dbError(t, error.message));
  revalidatePath("/complaints");
  back("/complaints", "ok", "Complaint registered.");
}

export async function setComplaintStatus(f: FormData) {
  const { t } = await ctx({ roles: ["owner", "storekeeper", "sales_clerk"] });
  const status = String(f.get("status") ?? "");
  if (!(COMPLAINT_STATUS as readonly string[]).includes(status)) back("/complaints", "err", "Unknown status.");
  const sb = await supabaseServer();
  const { error } = await sb.rpc("set_complaint_status", { p_complaint: String(f.get("id")), p_status: status, p_note: String(f.get("note") ?? "") });
  if (error) back("/complaints", "err", dbError(t, error.message));
  revalidatePath("/complaints");
  back("/complaints", "ok", t("common.saved"));
}
