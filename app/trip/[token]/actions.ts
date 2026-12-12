"use server";
import { redirect } from "next/navigation";
import { clientIp } from "@/lib/ip";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { checkPhoto } from "@/lib/trips";

const TYPES = { jpg: "image/jpeg", png: "image/png" } as const;

/** Only our own sentences reach the driver; anything else is a plain "try again". */
function driverError(m: string | undefined): string {
  if (/link expired/i.test(m ?? "")) return "This link has expired. Ask the Henix office for a new one.";
  if (/already closed/i.test(m ?? "")) return "This drop is already done.";
  if (/who received/i.test(m ?? "")) return "Write the name of the person who received the bags.";
  if (/why it was not/i.test(m ?? "")) return "Write why it was not delivered.";
  if (/too many/i.test(m ?? "")) return "Too many tries. Wait a few minutes.";
  if (/cancelled invoice/i.test(m ?? "")) return "This order was cancelled by the office. Do not deliver it; call the office.";
  return "It was not saved. Try again, or call the Henix office.";
}

// The driver closes one drop: Delivered (receiver name, optional photo) or Not delivered (reason).
export async function driverCloseStop(f: FormData) {
  const token = String(f.get("token") ?? "");
  const stop = String(f.get("stop_id") ?? "");
  if (!/^[0-9a-f]{40,128}$/.test(token) || !/^[0-9a-f-]{36}$/.test(stop)) redirect("/trip/invalid");
  const back = (kind: "ok" | "err", msg: string): never => redirect(`/trip/${token}?${kind}=${encodeURIComponent(msg)}#s-${stop}`);
  const ok = f.get("result") === "delivered";
  const admin = supabaseAdmin();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `trip-act-ip:${await clientIp()}`, p_max: 60, p_window_seconds: 600 });
  if (!allowed) back("err", driverError("too many"));

  let path: string | null = null;
  const photo = f.get("photo");
  if (ok && photo instanceof File && photo.size > 0) {
    const checked = checkPhoto(photo.size, new Uint8Array(await photo.slice(0, 8).arrayBuffer()));
    if ("error" in checked) back("err", checked.error);
    const { ext } = checked as { ext: "jpg" | "png" };
    const { data: key, error } = await admin.rpc("public_trip_photo_key", { p_token: token, p_stop: stop });
    if (error || !key) back("err", driverError(error?.message));
    path = `${key}.${ext}`;
    const up = await admin.storage.from("delivery-photos").upload(path, photo, { contentType: TYPES[ext], upsert: true });
    if (up.error) back("err", "The photo could not be stored. Try again, or save without a photo.");
  }
  const { error } = await admin.rpc("public_trip_close_stop", {
    p_token: token, p_stop: stop, p_ok: ok, p_received_by: String(f.get("received_by") ?? ""),
    p_reason: String(f.get("reason") ?? ""), p_photo: path,
  });
  if (error) {
    if (path) await admin.storage.from("delivery-photos").remove([path]);
    back("err", driverError(error.message));
  }
  back("ok", ok ? "Saved: delivered. Thank you." : "Saved: not delivered. The office can see it.");
}
