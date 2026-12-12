import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { publicSiteRewrite } from "@/lib/site";

const PUBLIC = [/^\/feeds$/, /^\/robots\.txt$/, /^\/sitemap\.xml$/, /^\/shop(\/|$)/, /^\/supplier\//, /^\/login/, /^\/auth\/callback/, /^\/invite\//, /^\/o\//, /^\/c\//, /^\/q\//, /^\/v\//, /^\/trip\//, /^\/api\/o\//, /^\/api\/pdf\//, /^\/api\/inbox\/email$/, /^\/api\/cron\/morning$/, /^\/api\/cron\/etims$/, /^\/api\/mpesa\/(confirmation|validation)$/, /^\/api\/paybill\/[^/]+\/(confirmation|validation)$/, /^\/manifest/, /^\/icon/, /^\/install$/];

// Refreshes the Supabase session cookie and sends visitors without a session to /login.
export async function proxy(request: NextRequest) {
  // On the public website domain (PUBLIC_SITE_HOSTS), the front page is the landing page.
  const landing = publicSiteRewrite(request.headers.get("host"), request.nextUrl.pathname, process.env.PUBLIC_SITE_HOSTS);
  if (landing) {
    const url = request.nextUrl.clone();
    url.pathname = landing;
    return NextResponse.rewrite(url);
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;
  if (!data.user && !PUBLIC.some((r) => r.test(path))) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|logo.svg|icon.svg|manifest.webmanifest|sw.js|offline.html).*)"],
};
