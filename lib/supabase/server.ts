import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/** Supabase client acting as the logged-in user. Every query goes through RLS. */
export async function supabaseServer() {
  const cookieStore = await cookies();
  // No generated types yet: rows are loosely typed (eslint-disable-next-line @typescript-eslint/no-explicit-any)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return createServerClient<any>(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // called from a Server Component: the proxy refreshes the session instead
        }
      },
    },
  });
}
