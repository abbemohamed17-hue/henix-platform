// Staff log in with phone + password. Supabase needs an SMS provider for real phone logins,
// so each phone number maps to a hidden email address that only this app uses.
export function normalizePhone(input: string): string {
  let d = input.replace(/[^\d+]/g, "");
  if (d.startsWith("00")) d = "+" + d.slice(2);
  if (d.startsWith("0") && d.length >= 9) d = "+252" + d.slice(1); // local Somali number
  if (!d.startsWith("+")) d = "+" + d;
  return d;
}

export function phoneToEmail(phone: string): string {
  return `p${normalizePhone(phone).replace(/\D/g, "")}@phone.henix.app`;
}

export function loginEmail(input: string): string {
  return input.includes("@") ? input.trim().toLowerCase() : phoneToEmail(input);
}

/** Digits for wa.me: 0612.. and 00252.. become 252612.. so local numbers open the right chat. */
export function waDigits(phone: string | null | undefined): string {
  return (phone ?? "").replace(/\D/g, "") ? normalizePhone(phone ?? "").replace(/\D/g, "") : "";
}

export function waLink(phone: string | null | undefined, text: string): string {
  const digits = waDigits(phone);
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

/**
 * Login ids to try, in order. A local number with a leading 0 is read as Somali (+252) first,
 * then as Kenyan (+254), so Nairobi staff can type 07.. as well as +2547...
 */
export function loginCandidates(input: string): string[] {
  if (input.includes("@")) return [loginEmail(input)];
  const d = input.replace(/[^\d+]/g, "");
  const first = phoneToEmail(input);
  if (d.startsWith("0") && !d.startsWith("00") && d.length >= 9) return [first, phoneToEmail("+254" + d.slice(1))];
  return [first];
}
