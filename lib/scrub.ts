// Removes personal data and secrets from text before it is logged: e-mail addresses, phone numbers,
// long tokens (order links, invites, JWTs, keys) and the private part of paths.
export function scrub(s: string): string {
  return s
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[jwt]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\b[0-9a-f]{32,}\b/gi, "[token]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "[id]")
    .replace(/\+?\d[\d\s-]{7,}\d/g, "[phone]")
    .slice(0, 500);
}

// Path for the log: no query string (it can hold names, phone numbers, messages) and no tokens.
export function scrubPath(path: string): string {
  return scrub(path.split("?")[0]).replace(/^\/(o|c|invite|supplier)\/[^/]+/, "/$1/[token]");
}
