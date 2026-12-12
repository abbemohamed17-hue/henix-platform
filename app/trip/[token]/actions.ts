"use server";
import { redirect } from "next/navigation";
import { clientIp } from "@/lib/ip";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { checkPhoto } from "@/lib/trips";
import { getT } from "@/lib/session";
import type { T } from "@/lib/i18n";

const TYPES = { jpg: "image/jpeg", png: "image/png" } as const;

/** Only our own sentences reach the driver; anything else is a plain "try again". */
function driverError(t: T, m: string | undefined): string {
  if (/link expired/i.test(m ?? "")) return t("trip.err_expired");
  if (/already closed/i.test(m ?? "")) return t("trip.err_closed");
  if (/who received/i.test(m ?? "")) return t("trip.err_who");
  if (/why it was not/i.test(m ?? "")) return t("trip.err_why");
  if (/too many/i.test(m ?? "")) return t("trip.err_many");
  if (/cancelled invoice/i.test(m ?? "")) return t("trip.err_cancelled");
  return t("trip.err_generic");
}

// The driver closes one drop: Delivered (receiver name, optional photo) or Not delivered (reason).
export async function driverCloseStop(f: FormData) {
  const token = String(f.get("token") ?? "");
  const stop = String(f.get("stop_id") ?? "");
  if (!/^[0-9a-f]{40,128}$/.test(token) || !/^[0-9a-f-]{36}$/.test(stop)) redirect("/trip/invalid");
  const back = (kind: "ok" | "err", msg: string): never => redirect(`/trip/${token}?${kind}=${encodeURIComponent(msg)}#s-${stop}`);
  const ok = f.get("result") === "delivered";
  const t = await getT();
  const admin = supabaseAdmin();
  const { data: allowed } = await admin.rpc("rate_limit_hit", { p_key: `trip-act-ip:${await clientIp()}`, p_max: 60, p_window_seconds: 600 });
  if (!allowed) back("err", driverError(t, "too many"));

  let path: string | null = null;
  const photo = f.get("photo");
  if (ok && photo instanceof File && photo.size > 0) {
    const checked = checkPhoto(photo.size, new Uint8Array(await photo.slice(0, 8).arrayBuffer()));
    if ("error" in checked) back("err", checked.error);
    const { ext } = checked as { ext: "jpg" | "png" };
    const { data: key, error } = await admin.rpc("public_trip_photo_key", { p_token: token, p_stop: stop });
    if (error || !key) back("err", driverError(t, error?.message));
    path = `${key}.${ext}`;
    const up = await admin.storage.from("delivery-photos").upload(path, photo, { contentType: TYPES[ext], upsert: true });
    if (up.error) back("err", t("trip.err_photo"));
  }
  const { error } = await admin.rpc("public_trip_close_stop", {
    p_token: token, p_stop: stop, p_ok: ok, p_received_by: String(f.get("received_by") ?? ""),
    p_reason: String(f.get("reason") ?? ""), p_photo: path,
  });
  if (error) {
    if (path) await admin.storage.from("delivery-photos").remove([path]);
    back("err", driverError(t, error.message));
  }
  back("ok", ok ? t("trip.ok_delivered") : t("trip.ok_failed"));
}
