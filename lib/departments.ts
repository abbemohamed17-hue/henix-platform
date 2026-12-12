/** The departments of a feed mill: what each one does, its daily jobs, colour and one-click actions. */
export type Dept = {
  key: string; name: string; icon: string; color: string;
  does: string; jobs: string[];
  /** machine areas that belong here (matched case-insensitively); "*" = every machine */
  areas?: RegExp | "*";
  links: [href: string, label: string][];
};

export const MILL_DEPTS: Dept[] = [
  {
    key: "gate", name: "Gate & intake", icon: "scale", color: "#2F7A4B",
    does: "Receives every truck of raw material: weighs it, checks quality and accepts or rejects the load.",
    jobs: ["Weigh trucks in and out", "Moisture and aflatoxin test on grain", "Accept or reject the delivery (GRN)", "Keep the gate book in line with the system"],
    areas: /gate|weigh|intake/i,
    links: [["/mill/intake", "Record a delivery"], ["/mill/suppliers", "Suppliers"], ["/routines?dept=gate", "Daily checks"], ["/log?dept=gate", "Logbook"]],
  },
  {
    key: "stock", name: "Raw store & stock", icon: "wheat", color: "#3B6E8F",
    does: "Keeps raw material and finished bags safe, dry and counted. Oldest stock goes out first.",
    jobs: ["Store bags dry, off the floor, oldest first", "Pest and rat traps", "Stock count", "Register waste and damaged bags"],
    areas: /store|silo|warehouse/i,
    links: [["/mill/raw-store", "Raw store"], ["/mill/stock", "Finished stock"], ["/waste", "Register waste"], ["/routines?dept=stock", "Daily checks"], ["/log?dept=stock", "Logbook"]],
  },
  {
    key: "production", name: "Production", icon: "factory", color: "#1F5132",
    does: "Grinds, mixes, pellets and bags feed by recipe. Every batch gets a number and becomes a lot.",
    jobs: ["Plan and run batches by recipe", "Clean the mixer between feed types", "Check bag weights (10 per batch)", "Keep a sample of each batch"],
    areas: /mill|mix|pellet|grind|hammer|bag|cool|boiler|line|production|utilit/i,
    links: [["/mill/production", "Batches"], ["/mill/recipes", "Recipes"], ["/mill/board", "Morning board"], ["/routines?dept=production", "Daily checks"], ["/log?dept=production", "Logbook"]],
  },
  {
    key: "machines", name: "Machines & maintenance", icon: "cog", color: "#8A5A12",
    does: "Keeps every machine running: service on time, repairs fast, locks the area while working.",
    jobs: ["Planned service", "Repair faults (work orders)", "Lock out machines before work", "Generator, boiler and power checks"],
    areas: "*",
    links: [["/mill/machines", "Machines"], ["/jobs", "Work orders"], ["/service", "Report a problem"], ["/mill/notices#lock", "Lock an area"], ["/log?dept=machines", "Logbook"]],
  },
  {
    key: "quality", name: "Quality", icon: "flask", color: "#6B4C9A",
    does: "Makes sure the grain coming in and the feed going out is safe for animals.",
    jobs: ["Test grain at the gate", "Retained samples of every batch", "Trace a bag back to supplier", "Record quality problems"],
    links: [["/mill/trace", "Trace a bag"], ["/mill/intake", "Intake tests"], ["/routines?dept=quality", "Daily checks"], ["/log?dept=quality", "Logbook"]],
  },
  {
    key: "transport", name: "Loading & transport", icon: "truck", color: "#B0461F",
    does: "Loads trucks for Mogadishu and Kenyan customers, with the loading sheet and the right lots.",
    jobs: ["Load trucks with the oldest lots", "Loading sheet for Mogadishu", "Own delivery runs", "Truck checks before leaving"],
    areas: /truck|load|transport|vehicle/i,
    links: [["/mill/cargo", "Trucks to Mogadishu"], ["/deliveries", "Delivery runs"], ["/routines?dept=transport", "Daily checks"], ["/log?dept=transport", "Logbook"]],
  },
  {
    key: "safety", name: "Safety", icon: "hardhat", color: "#B3261E",
    does: "Keeps people safe: fire, dust, lockouts and accidents. Every accident and near miss is written down.",
    jobs: ["Fire extinguishers checked", "Dust cleaned (fire risk)", "Lockouts respected", "Write every accident or near miss"],
    links: [["/mill/notices", "Messages & lockouts"], ["/log?dept=safety", "Safety log"], ["/routines?dept=safety", "Daily checks"], ["/mill/board", "Safety calendar"]],
  },
  {
    key: "office", name: "Office & sales", icon: "office", color: "#4A5A4C",
    does: "Sells feed in Kenya, collects the money and keeps the papers in order.",
    jobs: ["Sales and orders", "Invoices and payments", "Cash and M-Pesa matched daily", "Supplier payments"],
    links: [["/counter", "Sale"], ["/orders", "Orders"], ["/crm", "CRM"], ["/crm?tab=call", "Customers to call"], ["/money?tab=invoices", "Invoices"], ["/routines?dept=office", "Daily checks"], ["/log?dept=office", "Logbook"]],
  },
];

export const deptByKey = (k: string) => MILL_DEPTS.find((d) => d.key === k);

/** Does a machine area belong to this department? */
export function inDept(d: Dept, area: string | null | undefined) {
  if (d.areas === "*") return true;
  if (!d.areas) return false;
  return d.areas.test(area ?? "");
}
