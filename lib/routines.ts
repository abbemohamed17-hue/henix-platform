type R = [department: string, title: string, shift: string | null];

/** Typical daily checks. Henix removes or adds their own on /routines. */
export const STARTER_ROUTINES: Record<"mill" | "sales", R[]> = {
  mill: [
    ["gate", "Weighbridge zero check before the first truck", "morning"],
    ["gate", "Gate book: trucks in and out match the system", "evening"],
    ["quality", "Moisture and aflatoxin test on every grain truck", "day"],
    ["quality", "Keep a retained sample of each production batch", "day"],
    ["stock", "Raw store: oldest stock first, no wet or mouldy bags", "morning"],
    ["stock", "Rat and pest traps checked", "morning"],
    ["production", "Hammer mill screens and magnets cleaned", "morning"],
    ["production", "Mixer emptied and cleaned between feed types", "day"],
    ["production", "Bag weights spot-checked (10 bags per batch)", "day"],
    ["machines", "Pellet mill and boiler: grease and pressure check", "morning"],
    ["machines", "Generator: fuel, oil and water level", "morning"],
    ["transport", "Delivery truck: tyres, oil, lights before leaving", "morning"],
    ["safety", "Fire extinguishers in place and charged", "morning"],
    ["safety", "Dust cleaned from floors and motors (fire risk)", "evening"],
    ["office", "Cash and M-Pesa matched with the day's sales", "evening"],
  ],
  sales: [
    ["sales", "Shop open, prices and stock list ready", "morning"],
    ["stock", "Store: oldest bags in front, no wet or torn bags", "morning"],
    ["stock", "Rat and pest traps checked", "morning"],
    ["sales", "Orders of the day dispatched or planned", "evening"],
    ["office", "Cash and mobile money matched with the day's sales", "evening"],
    ["safety", "Doors locked, lights and power off", "evening"],
  ],
};
