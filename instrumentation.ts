import type { Instrumentation } from "next";

// Error tracking without personal data: every server error becomes one JSON line in the Vercel
// runtime logs (Vercel > Project > Logs, filter "henix-error"). The digest matches the code the
// user sees on the error page. No headers, cookies, form values, query strings or names are logged.
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const { scrub, scrubPath } = await import("./lib/scrub");
  const e = err as Error & { digest?: string };
  console.error(JSON.stringify({
    tag: "henix-error",
    at: new Date().toISOString(),
    digest: e.digest ?? null,
    method: request.method,
    path: scrubPath(request.path),
    route: context.routePath,
    kind: context.routeType,
    name: e.name,
    message: scrub(String(e.message ?? "")),
  }));
};
