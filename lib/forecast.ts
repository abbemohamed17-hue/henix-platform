// Cash forecast: running total over the buckets cash_forecast() returns. Pure, integer minor units.

export type ForecastRow = {
  bucket: number; starts_on: string | null; ends_on: string; currency: string;
  money_in_minor: number | string; money_out_minor: number | string; invoices: number; planned: number;
};
export type ForecastLine = ForecastRow & { in: number; out: number; net: number; running: number; counted: boolean };

/**
 * Adds net (in - out) and a running total that starts from the cash the owner has now.
 * Bucket 0 is late money (overdue invoices, planned expenses whose date has passed): it is
 * counted in the running total only when countLate is true.
 */
export function withRunning(rows: ForecastRow[], startMinor = 0, countLate = true): ForecastLine[] {
  let run = startMinor;
  return [...rows].sort((a, b) => a.bucket - b.bucket).map((r) => {
    const inn = Number(r.money_in_minor), out = Number(r.money_out_minor), net = inn - out;
    const counted = r.bucket !== 0 || countLate;
    if (counted) run += net;
    return { ...r, in: inn, out, net, running: run, counted };
  });
}

/** Average real expenses per week over the last weeks, from per-day totals (reference line only). */
export function weeklyAverage(dayTotals: { total_minor: number | string }[], weeks = 8): number {
  const sum = dayTotals.reduce((a, d) => a + Number(d.total_minor), 0);
  return Math.round(sum / weeks);
}
