// Reads an incoming email as sent by the common "email to web address" services, into one shape.
// Supported: plain JSON (from, from_name, subject, text, html, message_id) as a Cloudflare Email Worker,
// Zapier or Make would send; Postmark inbound JSON; SendGrid Inbound Parse and Mailgun form posts.

export type InboundEmail = { fromName: string | null; fromEmail: string | null; subject: string; body: string; messageId: string | null };

type Bag = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

/** "Asha Farm <asha@farm.so>" -> { name: "Asha Farm", email: "asha@farm.so" } */
export function splitAddress(raw: string): { name: string | null; email: string | null } {
  const s = raw.trim();
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || null, email: m[2].trim().toLowerCase() || null };
  const e = s.match(/[^\s<>"]+@[^\s<>"]+/);
  return { name: null, email: e ? e[0].toLowerCase() : null };
}

/** Very small HTML to text: keeps line breaks, drops tags, scripts and styles, decodes common entities. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function headerValue(headers: unknown, name: string): string {
  if (Array.isArray(headers)) {
    const h = headers.find((x) => str((x as Bag)?.Name ?? (x as Bag)?.name).toLowerCase() === name.toLowerCase()) as Bag | undefined;
    return h ? str(h.Value ?? h.value) : "";
  }
  if (typeof headers === "string") {
    const m = headers.match(new RegExp(`^${name}:\\s*(.+)$`, "im"));
    return m ? m[1].trim() : "";
  }
  return "";
}

export function parseInbound(b: Bag): InboundEmail {
  // Postmark
  const full = b.FromFull as Bag | undefined;
  const fromRaw = str(b.from ?? b.From ?? b.sender ?? "");
  const addr = splitAddress(fromRaw);
  const fromEmail = (str(full?.Email) || str(b.from_email) || addr.email || "").toLowerCase() || null;
  const fromName = str(full?.Name) || str(b.FromName) || str(b.from_name) || addr.name || null;
  const subject = str(b.subject ?? b.Subject).trim();
  const text = str(b.text ?? b.TextBody ?? b["body-plain"] ?? b["stripped-text"]).trim();
  const html = str(b.html ?? b.HtmlBody ?? b["body-html"]);
  const body = text || (html ? htmlToText(html) : "");
  const messageId = (str(b.message_id ?? b.MessageID ?? b["Message-Id"] ?? b["message-id"])
    || headerValue(b.Headers ?? b.headers, "Message-ID")).trim() || null;
  return { fromName: fromName?.trim() || null, fromEmail, subject, body, messageId };
}

/** Same length and same bytes, without leaking where they differ through timing. */
export function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
