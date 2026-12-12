import "server-only";
import { LATE_DAYS, type MorningData } from "./morning";

/**
 * Reads the morning report of each branch. `fn` is morning_report (signed-in user: the database
 * checks owner / accountant tick per branch) or morning_report_service (the cron job, service key).
 * A branch the reader may not open is left out.
 */
export async function loadMorning(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: unknown }> }, fn: "morning_report" | "morning_report_service", branchIds: string[], day: string,
): Promise<MorningData[]> {
  const got = await Promise.all(branchIds.map((id) =>
    sb.rpc(fn, { p_branch: id, p_day: day, p_late_days: LATE_DAYS }).then(({ data, error }) => (error || !data ? null : (data as MorningData)))));
  return got.filter((x): x is MorningData => x !== null);
}
