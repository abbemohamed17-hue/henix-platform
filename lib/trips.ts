// Delivery trips: pure helpers shared by the planning screen, the trip page and the driver link.

export const TRIP_PHOTO_MAX = 4.5 * 1024 * 1024;

/** JPG or PNG by the file's first bytes (never by its name or the browser's type). */
export function photoKind(head: Uint8Array): "jpg" | "png" | null {
  const starts = (...b: number[]) => b.every((x, i) => head[i] === x);
  if (starts(0xff, 0xd8, 0xff)) return "jpg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  return null;
}

/** Check a photo before it is stored: size and real type. Returns the extension or an error text. */
export function checkPhoto(size: number, head: Uint8Array): { ext: "jpg" | "png" } | { error: string } {
  if (size <= 0) return { error: "The photo is empty." };
  if (size > TRIP_PHOTO_MAX) return { error: "The photo is larger than 4.5 MB. Take it again." };
  const ext = photoKind(head);
  return ext ? { ext } : { error: "Use a JPG or PNG photo." };
}

export const NO_AREA = "No area set";

/** Group items by area (trimmed, case-insensitive); groups sorted by name, "No area set" last. */
export function groupByArea<T>(items: T[], areaOf: (x: T) => string | null | undefined): { area: string; items: T[] }[] {
  const map = new Map<string, { area: string; items: T[] }>();
  for (const x of items) {
    const raw = (areaOf(x) ?? "").trim();
    const key = raw ? raw.toLowerCase() : "";
    if (!map.has(key)) map.set(key, { area: raw || NO_AREA, items: [] });
    map.get(key)!.items.push(x);
  }
  return [...map.entries()]
    .sort(([a, x], [b, y]) => (a === "" ? 1 : b === "" ? -1 : x.area.localeCompare(y.area)))
    .map(([, g]) => g);
}

export type LoadLine = { product: string; bags: number };

/** Truck load sheet: bags per product over all lines, sorted by product name. */
export function loadSheet(lines: LoadLine[]): { lines: LoadLine[]; total: number } {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.product, (m.get(l.product) ?? 0) + l.bags);
  const out = [...m.entries()].map(([product, bags]) => ({ product, bags })).sort((a, b) => a.product.localeCompare(b.product));
  return { lines: out, total: out.reduce((a, l) => a + l.bags, 0) };
}

/** The WhatsApp message that sends the driver his trip link. */
export function driverMessage(o: { branch: string; number: string; date: string; stops: number; bags: number; url: string; driver?: string | null }) {
  return [
    `Hello${o.driver ? ` ${o.driver}` : ""}, this is Henix ${o.branch}.`,
    `Your delivery trip ${o.number} on ${o.date}: ${o.stops} drops, ${o.bags} bags.`,
    `Open the list here and press Delivered at each customer:`,
    o.url,
    `The link works for 3 days. Do not forward it.`,
  ].join("\n");
}
