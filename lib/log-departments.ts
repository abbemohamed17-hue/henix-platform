/** Logbook departments. `write` = offered when writing; the rest are older labels still shown when reading. */
export const DEPARTMENTS: { v: string; l: string; write?: boolean }[] = [
  { v: "production", l: "Production", write: true },
  { v: "stock", l: "Store / stock", write: true },
  { v: "sales", l: "Sales", write: true },
  { v: "gate", l: "Gate / intake", write: true },
  { v: "machines", l: "Machines", write: true },
  { v: "service", l: "Service / repairs", write: true },
  { v: "transport", l: "Transport / trucks", write: true },
  { v: "safety", l: "Safety / accident", write: true },
  { v: "quality", l: "Quality", write: true },
  { v: "office", l: "Office / admin", write: true },
  { v: "people", l: "People / HR", write: true },
  { v: "other", l: "Other", write: true },
  { v: "maintenance", l: "Machines / vehicles" },
];
export const deptLabel = (v: string) => DEPARTMENTS.find((d) => d.v === v)?.l ?? v;
