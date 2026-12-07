"use server";
import { redirect } from "next/navigation";
import { verifyDoc } from "@/lib/sign";
import { supabaseAdmin } from "@/lib/supabase/admin";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const int = (v: string) => (/^\d{1,9}$/.test(v.replace(/[ ,]/g, "")) ? Number(v.replace(/[ ,]/g, "")) : null);

/** A supplier announces a delivery from their signed statement link. */
export async function announceDelivery(f: FormData) {
  const id = s(f, "supplier_id"), exp = s(f, "exp"), sig = s(f, "sig");
  const here = `/supplier/${id}?exp=${encodeURIComponent(exp)}&sig=${encodeURIComponent(sig)}`;
  if (!verifyDoc("supplier", id, exp || null, sig || null)) redirect(here);
  const bags = int(s(f, "bags")), kg = int(s(f, "kg"));
  if (!bags && !kg) redirect(`${here}&err=${encodeURIComponent("Write how many bags or how many kg.")}`);
  const { error } = await supabaseAdmin().rpc("supplier_announce", {
    p_supplier: id, p_material: s(f, "material_id"), p_bags: bags, p_kg: kg, p_plate: s(f, "plate"),
    p_driver_phone: s(f, "driver_phone"), p_expected: s(f, "expected_on") || null, p_note: s(f, "note"),
  });
  if (error) redirect(`${here}&err=${encodeURIComponent("Could not save. Check the numbers and the date.")}`);
  redirect(`${here}&ok=${encodeURIComponent("Thank you. Henix's gate can see your delivery now.")}`);
}
