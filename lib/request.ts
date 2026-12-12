const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The form's one-time request key (see components/RequestKey), or null if missing or malformed. */
export function requestId(f: FormData): string | null {
  const v = String(f.get("request_id") ?? "");
  return UUID.test(v) ? v.toLowerCase() : null;
}

export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
