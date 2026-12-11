/** Cuts s so it fits in max points (width measures it), ending with "..." when cut. */
export function fitText(s: string, width: (s: string) => number, max: number): string {
  if (width(s) <= max) return s;
  let n = s.length;
  while (n > 0 && width(s.slice(0, n) + "...") > max) n--;
  return s.slice(0, n).trimEnd() + "...";
}
