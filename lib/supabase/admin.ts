import "server-only";
import { createClient } from "@supabase/supabase-js";

/**
 * Service-key client. Server only. Used for:
 * creating logins from an invite, the public order-link pages, signed PDF links,
 * rate limits, and the owner's "Make new password" for a staff login.
 */
export function supabaseAdmin() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return createClient<any>(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
