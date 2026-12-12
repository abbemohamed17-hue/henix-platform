import { formatMinor } from "./money";

/** One row of the customer_crm view. */
export type CrmRow = {
  customer_id: string; branch_id: string; name: string; phone: string | null; location: string | null;
  currency: string; credit_limit_minor: number | null; whatsapp_confirmed_at: string | null;
  orders_count: number; first_order_at: string | null; last_order_at: string | null; open_orders: number;
  bags_total: number; bags_90d: number; usual_bags: number | null; usual_gap_days: number | null;
  next_order_due_on: string | null; days_since_last_order: number | null;
  open_minor: number; overdue_minor: number; oldest_due_on: string | null;
  last_contact_at: string | null; next_follow_up_on: string | null; created_at: string;
  company: string | null; email: string | null; contact_person: string | null; stage: Stage; source: string | null;
  assigned_staff_id: string | null; assigned_name: string | null; lost_reason: string | null; stage_changed_at: string | null;
};

export type Stage = "lead" | "interested" | "ready" | "customer" | "lost";
export const STAGES: { key: Stage; label: string; hint: string }[] = [
  { key: "lead", label: "New lead", hint: "Heard of them, not talked yet" },
  { key: "interested", label: "Interested", hint: "Talked, wants to know more" },
  { key: "ready", label: "Ready to buy", hint: "Asked for price or a quote" },
  { key: "customer", label: "Customer", hint: "Has ordered" },
  { key: "lost", label: "Lost", hint: "Said no or went elsewhere" },
];
export const SOURCES: Record<string, string> = {
  whatsapp: "WhatsApp", webshop: "Web shop", walk_in: "Walked in", referral: "Referral", visit: "Our visit",
  phone: "Phone call", market: "Market / event", other: "Other",
};

export type CallReason = { kind: "follow_up" | "reorder" | "overdue" | "first_order"; text: string; score: number };

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * Why this customer should be called today, most urgent first; empty when nobody needs to call.
 * - a follow-up date that has come
 * - the next order is due (usual gap passed) and nothing is on order, unless a later follow-up is planned
 * - money past its due date
 * - a customer added 7+ days ago who has never ordered
 */
export function callReasons(r: CrmRow, today: string): CallReason[] {
  const out: CallReason[] = [];
  const laterFollowUp = r.next_follow_up_on != null && r.next_follow_up_on > today;
  if (r.next_follow_up_on && r.next_follow_up_on <= today) {
    const late = daysBetween(r.next_follow_up_on, today);
    out.push({ kind: "follow_up", score: 1000 + late, text: late > 0 ? `Follow-up was due ${late} day${late === 1 ? "" : "s"} ago` : "Follow-up today" });
  }
  if (r.next_order_due_on && r.next_order_due_on <= today && r.open_orders === 0 && !laterFollowUp) {
    const late = daysBetween(r.next_order_due_on, today);
    out.push({ kind: "reorder", score: 500 + late,
      text: `Usually orders every ${r.usual_gap_days} days${r.orders_count < 2 ? " (one order so far)" : ""}; last order ${r.days_since_last_order} days ago` });
  }
  if (Number(r.overdue_minor) > 0 && !laterFollowUp) {
    out.push({ kind: "overdue", score: 300 + (r.oldest_due_on ? daysBetween(r.oldest_due_on, today) : 0),
      text: `Owes ${formatMinor(r.overdue_minor, r.currency)} past the due date` });
  }
  if (r.orders_count === 0 && !laterFollowUp && daysBetween(r.created_at.slice(0, 10), today) >= 7) {
    out.push({ kind: "first_order", score: 100, text: "Added but never ordered" });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Customers to call today, most urgent first. */
export function callList(rows: CrmRow[], today: string) {
  return rows
    .map((r) => ({ r, reasons: callReasons(r, today) }))
    .filter((x) => x.reasons.length > 0)
    .sort((a, b) => b.reasons[0].score - a.reasons[0].score);
}

/** Ready-written messages. Staff pick one, can change the words, and send on WhatsApp or SMS. */
export type MessageKey = "reorder" | "payment" | "quiet" | "welcome" | "new_stock" | "offer" | "thanks" | "follow_up" | "quote";
const amount = (r: CrmRow) => formatMinor(Number(r.overdue_minor) || Number(r.open_minor), r.currency);
export const MESSAGES: { key: MessageKey; label: string; when: (r: CrmRow) => boolean; text: (r: CrmRow, branch: string) => string }[] = [
  { key: "reorder", label: "Time to restock", when: (r) => r.orders_count > 0,
    text: (r, b) => `Hello ${r.name}, this is Henix ${b}. It is time to restock your feed${r.usual_bags ? ` (last time about ${r.usual_bags} bags)` : ""}. Shall we prepare your order? Reply with the bags you need.` },
  { key: "payment", label: "Payment reminder", when: (r) => Number(r.open_minor) > 0,
    text: (r, b) => `Hello ${r.name}, this is Henix ${b}. A friendly reminder: ${amount(r)} is open on your account. Please tell us when you can pay. Thank you.` },
  { key: "quiet", label: "We miss you", when: (r) => r.orders_count > 0,
    text: (r, b) => `Hello ${r.name}, this is Henix ${b}. We have not seen you for a while. Fresh feed is in stock. Can we help you with an order this week?` },
  { key: "welcome", label: "Welcome / first order", when: (r) => r.orders_count === 0,
    text: (r, b) => `Hello ${r.name}, this is Henix ${b}. Thank you for choosing Henix. Tell us which feed and how many bags you need and we will prepare it for you.` },
  { key: "new_stock", label: "New stock arrived", when: () => true,
    text: (r, b) => `Hello ${r.name}, good news from Henix ${b}: a new truck of fresh feed has arrived. Order now while stock lasts. Reply with the feed and number of bags.` },
  { key: "offer", label: "Price offer", when: () => true,
    text: (r, b) => `Hello ${r.name}, this is Henix ${b}. We have a good price for you this week${r.usual_bags ? ` on ${r.usual_bags} bags` : ""}. Reply and we will send you a quote.` },
  { key: "follow_up", label: "Follow-up", when: () => true,
    text: (r, b) => `Hello ${r.name}, this is Henix ${b}, following up on our last talk. Are you ready to order? We can prepare and deliver your feed.` },
  { key: "quote", label: "About our quote", when: () => true,
    text: (r, b) => `Hello ${r.name}, this is Henix ${b}. Did you see the price offer we sent you? It is valid for a few more days. Reply "yes" and we prepare your order.` },
  { key: "thanks", label: "Thank you", when: (r) => r.orders_count > 0,
    text: (r, b) => `Hello ${r.name}, thank you for buying from Henix ${b}. We are happy to serve you. If you need anything, just reply here.` },
];

/** The messages that fit this customer, the best one for the reason first. */
export function messagesFor(r: CrmRow, branch: string, first?: MessageKey) {
  const list = MESSAGES.filter((m) => m.when(r)).map((m) => ({ key: m.key, label: m.label, text: m.text(r, branch) }));
  const i = first ? list.findIndex((m) => m.key === first) : -1;
  if (i > 0) list.unshift(...list.splice(i, 1));
  return list;
}

/** Kept for the single-text buttons. */
export const waText = Object.fromEntries(MESSAGES.map((m) => [m.key, m.text])) as Record<MessageKey, (r: CrmRow, b: string) => string>;

export const OUTCOME_LABEL: Record<string, string> = {
  ordered: "Ordered", will_order: "Will order", no_answer: "No answer", not_now: "Not now",
  complaint: "Complaint", paid: "Paid", promised_to_pay: "Promised to pay",
};
export const KIND_LABEL: Record<string, string> = { call: "📞 Call", whatsapp: "💬 WhatsApp", visit: "🚶 Visit", note: "📝 Note" };

/** One ready message for today, with why it is on the list. */
export type QueueItem = { r: CrmRow; key: MessageKey; why: string };
type OpenQuote = { customer_id: string; number: string; valid_until: string; issued_on?: string; opened?: boolean };

/** Days after a quote is made (and sent) before staff follow it up, when it has not become an order. */
export const QUOTE_FOLLOW_UP_DAYS = 3;

/** An open quote made 3 or more days ago, still valid and not turned into an order: time to follow up. */
export function quoteFollowUpDue(q: { status: string; issued_on: string; valid_until: string }, today: string) {
  return q.status === "open" && q.valid_until >= today && daysBetween(q.issued_on.slice(0, 10), today) >= QUOTE_FOLLOW_UP_DAYS;
}

const daysAgo = (iso: string | null, today: string) => (iso ? daysBetween(iso.slice(0, 10), today) : 99999);

/**
 * Today's messages, so the follow-up work is prepared by the system and staff only press Send.
 * A customer contacted in the last 3 days is left alone (sending a message counts as contact).
 * One message per customer, the most important reason first.
 */
export function todaysMessages(rows: CrmRow[], quotes: OpenQuote[], today: string): QueueItem[] {
  const out: QueueItem[] = [];
  const quoteBy = new Map<string, OpenQuote>();
  for (const q of quotes) if (!quoteBy.has(q.customer_id) || q.valid_until < quoteBy.get(q.customer_id)!.valid_until) quoteBy.set(q.customer_id, q);
  for (const r of rows) {
    if (r.stage === "lost") continue;
    const fresh = daysAgo(r.last_contact_at, today) < 3;
    const followDue = r.next_follow_up_on != null && r.next_follow_up_on <= today;
    const q = quoteBy.get(r.customer_id);
    let item: QueueItem | null = null;
    if (followDue) item = { r, key: "follow_up", why: "Follow-up date has come" };
    else if (fresh) continue;
    else if (Number(r.overdue_minor) > 0) item = { r, key: "payment", why: `Owes ${formatMinor(r.overdue_minor, r.currency)} past due` };
    else if (q && daysBetween(today, q.valid_until) <= 2) item = { r, key: "quote", why: `Quote ${q.number} ends ${q.valid_until}` };
    else if (q && q.issued_on && quoteFollowUpDue({ status: "open", issued_on: q.issued_on, valid_until: q.valid_until }, today))
      item = { r, key: "quote", why: `Quote ${q.number} sent ${daysBetween(q.issued_on.slice(0, 10), today)} days ago, ${q.opened ? "opened" : "not opened"}, no order yet` };
    else if (r.orders_count > 0 && r.open_orders === 0 && r.next_order_due_on && r.next_order_due_on <= today
      && !(r.next_follow_up_on && r.next_follow_up_on > today)) item = { r, key: "reorder", why: `Due to reorder (every ~${r.usual_gap_days} days)` };
    else if (r.orders_count === 1 && daysAgo(r.first_order_at, today) <= 2) item = { r, key: "thanks", why: "First order: say thank you" };
    else if ((r.stage === "interested" || r.stage === "ready") && daysAgo(r.stage_changed_at, today) >= 2) item = { r, key: "offer", why: r.stage === "ready" ? "Lead is ready to buy" : "Interested lead" };
    else if (r.stage === "lead" && daysAgo(r.created_at, today) >= 1) item = { r, key: "welcome", why: "New lead: first message" };
    if (item) out.push(item);
  }
  const rank: Record<MessageKey, number> = { follow_up: 0, payment: 1, quote: 2, reorder: 3, offer: 4, thanks: 5, welcome: 6, quiet: 7, new_stock: 8 };
  return out.sort((a, b) => rank[a.key] - rank[b.key]);
}
