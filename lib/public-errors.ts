/** Messages our own database functions raise on purpose. Anything else (a constraint, a type
 *  error, a missing function) is an internal detail and is never shown to a visitor. */
const KNOWN: [RegExp, string][] = [
  [/link expired|not valid/i, "This link has expired. Please ask Henix for a new one on WhatsApp."],
  [/already been used/i, "This link has already been used for an order."],
  [/name and phone are required/i, "Please write your name and phone number."],
  [/whole number/i, "Write the number of bags as a whole number."],
  [/basket is empty|nothing to order/i, "Your basket is empty."],
  [/too many lines/i, "Too many products in one order. Please split it in two."],
  [/too long/i, "Some text is too long. Please make it shorter."],
  [/not open yet|shop .*closed/i, "The shop is not open yet. Please message Henix on WhatsApp."],
  [/not enough stock/i, "We do not have that many bags right now. Please order fewer."],
  [/not sold|unknown product|no price/i, "One of the products is not for sale right now."],
  [/credit limit|credit blocked/i, "We cannot take this order online right now. Please call or message Henix on WhatsApp."],
  [/still being processed/i, "Your order is being sent. Please wait a moment."],
  [/too many complaints/i, "You sent several messages today. Please message Henix on WhatsApp."],
  [/delivery you received/i, "Choose one of the deliveries you received."],
  [/kind of complaint/i, "Choose what kind of problem it is."],
  [/write what is wrong/i, "Write what is wrong."],
];

export function publicError(message: string | null | undefined): string {
  const m = message ?? "";
  for (const [re, text] of KNOWN) if (re.test(m)) return text;
  return "The order could not be sent. Please try again, or message Henix on WhatsApp.";
}

/** True when a database message looks like an internal error rather than a sentence for people. */
export const isInternalError = (m: string) =>
  /syntax|uuid|violates|constraint|relation |column |function |duplicate key|null value|invalid input|operator|schema|42\d{3}|PGRST/i.test(m);
