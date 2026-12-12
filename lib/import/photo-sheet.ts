import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { MAX_ROWS, validateRows, type ImportProduct, type ImportRow } from "./loading-sheet";

/**
 * Reads a photo (or PDF) of a loading sheet / delivery note with Claude and turns it into
 * the same rows an Excel upload gives. The rows only fill a draft: a person still checks
 * the preview and presses Post (rule 5). Nothing here writes to the database.
 */

export const PHOTO_MODEL = "claude-opus-5-5";
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];

export function photoReadingEnabled(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

const LineSchema = z.object({
  product_as_written: z.string().describe("The product name exactly as written on the paper"),
  product_code: z.string().describe("The matching code from the product list, or an empty string if unsure"),
  bag_size_kg: z.string().describe("Bag size in kg as a number, e.g. 50. Empty if not written and not in the product code"),
  bags: z.string().describe("Number of bags as written, digits only. Empty if unreadable"),
  batch_no: z.string().describe("Batch or lot number for this line, empty if none"),
  cost_per_bag: z.string().describe("Cost per bag if written, digits and a dot only, else empty"),
  unsure: z.boolean().describe("True if any value on this line was hard to read"),
});

const SheetSchema = z.object({
  readable: z.boolean().describe("False if this is not a loading sheet, delivery note or stock list, or cannot be read"),
  date_loaded: z.string().describe("Date on the paper as YYYY-MM-DD, empty if none"),
  truck_plate: z.string(),
  driver: z.string(),
  waybill_ref: z.string().describe("Waybill, delivery note or reference number, empty if none"),
  currency: z.string().describe("Currency of the costs (USD or KES), empty if no costs are written"),
  lines: z.array(LineSchema),
});
export type SheetRead = z.infer<typeof SheetSchema>;

function prompt(products: ImportProduct[]): string {
  const list = products.map((p) => `- code "${p.import_name}" | ${p.bag_size_kg} kg | name "${p.name}"`).join("\n");
  return [
    "This is a photo of a paper from Henix Feeds (animal feed): a truck loading sheet, a delivery note or a stock list.",
    "Copy every product line you can see. One output line per product line on the paper.",
    "Do not guess numbers. If a number cannot be read, leave it empty and set unsure to true.",
    "Match each line to the product list below by meaning (spelling, abbreviations, Somali or Swahili words).",
    "Put the matching code in product_code only when you are confident; otherwise leave it empty.",
    "Ignore totals rows, signatures and stamps.",
    "",
    "Product list:",
    list,
  ].join("\n");
}

/** Calls Claude. Throws on API errors; the caller shows a plain message. */
export async function readSheetPhoto(data: Buffer, type: PhotoType, products: ImportProduct[]): Promise<SheetRead> {
  const client = new Anthropic();
  const b64 = data.toString("base64");
  const file: Anthropic.ContentBlockParam = type === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } }
    : { type: "image", source: { type: "base64", media_type: type, data: b64 } };
  const res = await client.messages.parse({
    model: PHOTO_MODEL,
    max_tokens: 16000,
    output_config: { effort: "medium", format: zodOutputFormat(SheetSchema) },
    messages: [{ role: "user", content: [file, { type: "text", text: prompt(products) }] }],
  });
  if (res.stop_reason === "refusal" || !res.parsed_output) throw new Error("photo_unreadable");
  return res.parsed_output;
}

const clean = (s: string, max = 200) => String(s ?? "").trim().slice(0, max);

/** Turns what Claude read into import rows, then runs the same checks as an Excel upload. */
export function sheetToRows(read: SheetRead, products: ImportProduct[], branchCurrency: string): ImportRow[] {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(read.date_loaded) ? read.date_loaded : null;
  const currency = (clean(read.currency, 3) || branchCurrency).toUpperCase();
  const rows: ImportRow[] = read.lines.slice(0, MAX_ROWS).map((l, i) => {
    const byCode = products.find((p) => p.import_name === l.product_code);
    return {
      line: i + 1,
      date_loaded: date,
      truck_plate: clean(read.truck_plate),
      driver: clean(read.driver),
      waybill_ref: clean(read.waybill_ref),
      product: byCode ? byCode.import_name : clean(l.product_as_written),
      bag_size_kg: byCode ? String(byCode.bag_size_kg) : clean(l.bag_size_kg),
      bags: null,
      bags_raw: clean(l.bags),
      batch_no: clean(l.batch_no),
      cost_raw: clean(l.cost_per_bag),
      cost_minor: null,
      currency,
      product_id: byCode?.id ?? null,
      status: "ok",
      // a line Claude was unsure about still blocks posting unless a person fixes or skips it
      skip: false,
    };
  });
  return validateRows(rows, products, branchCurrency);
}

/** Lines Claude flagged as hard to read (1-based line numbers), shown on the preview. */
export function unsureLines(read: SheetRead): number[] {
  return read.lines.slice(0, MAX_ROWS).flatMap((l, i) => (l.unsure ? [i + 1] : []));
}
