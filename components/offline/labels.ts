import type { DictKey, T } from "@/lib/i18n";

const KEYS = [
  "banner_offline", "banner_sending", "banner_waiting", "banner_failed", "banner_signed_out", "open_list", "empty",
  "status_waiting", "status_sending", "status_sent", "status_failed", "retry", "send_now", "remove", "remove_confirm",
  "saved_at", "sent_at", "tries", "other_user", "saved_sale", "saved_slow", "saved_login", "stale", "kind_sale",
  "kind_payment", "open_receipt", "open_order", "payment_saved",
] as const;

/** The offline texts for client components (they cannot call the translator themselves). */
export function offlineLabels(t: T): Record<string, string> {
  return Object.fromEntries(KEYS.map((k) => [k, t(`offline.${k}` as DictKey)]));
}
