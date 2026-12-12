// Sample data for the Nairobi mill demo (planned phase 5). Nothing here is stored in the
// database: it shows Henix how the mill's paper and Excel work comes together in one place.

export type Cell = string | number | { text: string; href?: string; badge?: "ok" | "warn" | "" };
export type Section = {
  key: string;
  title: string;
  intro: string;
  kpis?: [string, string][];
  columns: string[];
  rows: Cell[][];
};

const kes = (n: number) => `KES ${n.toLocaleString("en-US")}`;
const ok = (text: string): Cell => ({ text, badge: "ok" });
const warn = (text: string): Cell => ({ text, badge: "warn" });
const plain = (text: string): Cell => ({ text, badge: "" });
const link = (text: string, href: string): Cell => ({ text, href });

export const MILL_KPIS: [string, string, string][] = [
  ["Bags produced today", "1,240", "/mill/production"],
  ["Raw material in store", "182 t", "/mill/raw-store"],
  ["Machines running", "5 of 6", "/mill/machines"],
  ["Trucks on the way to Mogadishu", "2", "/mill/cargo"],
  ["Owed to suppliers", kes(2_340_000), "/mill/suppliers"],
  ["Sales today (Kenya)", kes(845_000), "/mill/sales"],
];

export const MILL_ALERTS = [
  "Soya cake is low: 6.2 t left, about 3 days of production.",
  "Pellet mill PM-2 is in maintenance: die change, back tomorrow 08:00.",
  "Truck KDB 456Y reached the Liboi border crossing, expected in Mogadishu on Thursday.",
];

export const SECTIONS: Section[] = [
  {
    key: "suppliers", title: "Suppliers and farmers",
    intro: "Everyone who delivers maize, soya, fishmeal and minerals. Balance owed and the last delivery per supplier.",
    kpis: [["Active suppliers", "38"], ["Owed to suppliers", kes(2_340_000)], ["Paid this month", kes(6_120_000)]],
    columns: ["Supplier", "Type", "Location", "Supplies", "Phone", "Last delivery", "Owed"],
    rows: [
      ["Kiprono Farmers Group", "Farmer group", "Eldoret", "White maize", "+254 722 410 118", "2026-12-06", kes(480_000)],
      ["Nakuru Grain Traders", "Trader", "Nakuru", "Maize, wheat bran", "+254 733 220 451", "2026-12-05", kes(615_000)],
      ["Mombasa Marine Products", "Importer", "Mombasa", "Fishmeal (omena)", "+254 711 908 330", "2026-12-03", kes(390_000)],
      ["Unga Feeds Supplies", "Trader", "Nairobi", "Soya cake, sunflower cake", "+254 720 556 014", "2026-12-04", kes(520_000)],
      ["Athi River Minerals", "Manufacturer", "Athi River", "Limestone, dicalcium phosphate", "+254 702 113 870", "2026-11-28", kes(120_000)],
      ["Wanjiru Mwangi", "Farmer", "Nairobi", "Yellow maize", "+254 790 334 221", "2026-12-06", kes(84_000)],
      ["Premix Africa Ltd", "Importer", "Nairobi", "Vitamin and mineral premix", "+254 709 662 410", "2026-11-25", kes(131_000)],
      ["Ochieng & Sons", "Trader", "Kisumu", "Cotton seed cake", "+254 724 880 093", "2026-12-02", ok("Paid")],
    ],
  },
  {
    key: "intake", title: "Raw material intake",
    intro: "Every delivery at the gate: weighed, moisture tested and graded. Replaces the intake book.",
    kpis: [["Deliveries today", "7"], ["Received today", "41.8 t"], ["Rejected this week", "1"]],
    columns: ["GRN", "Date", "Supplier", "Material", "Net weight", "Moisture", "Grade", "Price / kg", "Value", "Status"],
    rows: [
      ["GRN-NGO-2026-0412", "2026-12-07", "Wanjiru Mwangi", "Yellow maize", "6,200 kg", "12.8%", "A", "KES 41", kes(254_200), ok("In store")],
      ["GRN-NGO-2026-0411", "2026-12-07", "Kiprono Farmers Group", "White maize", "12,000 kg", "13.1%", "A", "KES 40", kes(480_000), ok("In store")],
      ["GRN-NGO-2026-0410", "2026-12-07", "Unga Feeds Supplies", "Soya cake", "8,000 kg", "10.2%", "A", "KES 65", kes(520_000), ok("In store")],
      ["GRN-NGO-2026-0409", "2026-12-06", "Mombasa Marine Products", "Fishmeal", "3,000 kg", "9.5%", "B", "KES 130", kes(390_000), ok("In store")],
      ["GRN-NGO-2026-0408", "2026-12-06", "Nakuru Grain Traders", "Wheat bran", "10,000 kg", "12.0%", "A", "KES 28", kes(280_000), ok("In store")],
      ["GRN-NGO-2026-0407", "2026-12-05", "Nakuru Grain Traders", "White maize", "2,600 kg", "16.4%", "C", "-", "-", warn("Rejected: moisture")],
      ["GRN-NGO-2026-0406", "2026-12-04", "Athi River Minerals", "Limestone", "4,000 kg", "-", "A", "KES 12", kes(48_000), ok("In store")],
    ],
  },
  {
    key: "raw-store", title: "Raw store",
    intro: "Raw materials in kg, worked out from intake minus what production used. Warns before you run out.",
    kpis: [["Total in store", "182 t"], ["Materials low", "2"], ["Store value", kes(7_450_000)]],
    columns: ["Material", "In store", "Reorder level", "Used per day", "Days left", "Status"],
    rows: [
      ["White maize", "64,500 kg", "30,000 kg", "9,800 kg", "6.6", ok("OK")],
      ["Yellow maize", "21,300 kg", "15,000 kg", "3,100 kg", "6.9", ok("OK")],
      ["Wheat bran", "38,200 kg", "20,000 kg", "4,600 kg", "8.3", ok("OK")],
      ["Soya cake", "6,200 kg", "12,000 kg", "2,050 kg", "3.0", warn("Low")],
      ["Sunflower cake", "17,800 kg", "10,000 kg", "1,700 kg", "10.5", ok("OK")],
      ["Fishmeal", "4,100 kg", "5,000 kg", "900 kg", "4.6", warn("Low")],
      ["Limestone", "22,000 kg", "8,000 kg", "1,300 kg", "16.9", ok("OK")],
      ["Premix (layers)", "1,450 kg", "500 kg", "95 kg", "15.3", ok("OK")],
      ["Empty 50 kg bags", "18,400 pcs", "8,000 pcs", "1,250 pcs", "14.7", ok("OK")],
    ],
  },
  {
    key: "recipes", title: "Recipes",
    intro: "One recipe per product, per tonne. Production takes the raw materials from the raw store by this recipe.",
    kpis: [["Products", "11"], ["Recipes changed this month", "2"]],
    columns: ["Product", "Version", "Ingredients per tonne", "Crude protein", "Cost per 50 kg bag"],
    rows: [
      ["Broiler Starter Crumbs", "v4", "Maize 52% · Soya cake 28% · Fishmeal 8% · Wheat bran 6% · Oil 2% · Limestone 1.5% · Premix 2.5%", "22%", kes(2_710)],
      ["Broiler Grower", "v3", "Maize 56% · Soya cake 24% · Fishmeal 6% · Wheat bran 8% · Oil 2% · Limestone 1.5% · Premix 2.5%", "20%", kes(2_590)],
      ["Broiler Finisher Pellets", "v3", "Maize 60% · Soya cake 20% · Fishmeal 4% · Wheat bran 10% · Oil 2.5% · Limestone 1.5% · Premix 2%", "18%", kes(2_480)],
      ["Layers Starter", "v2", "Maize 55% · Soya cake 22% · Fishmeal 5% · Wheat bran 13% · Limestone 2% · Premix 3%", "19%", kes(2_450)],
      ["Layers Grower Pellets", "v2", "Maize 50% · Wheat bran 25% · Sunflower cake 14% · Fishmeal 4% · Limestone 3% · Premix 4%", "16%", kes(2_220)],
      ["Layer Finisher", "v5", "Maize 50% · Soya cake 12% · Sunflower cake 12% · Wheat bran 12% · Limestone 9% · Premix 5%", "17%", kes(2_260)],
      ["Kienyeji Mash", "v1", "Maize 45% · Wheat bran 30% · Sunflower cake 15% · Limestone 6% · Premix 4%", "14%", kes(1_890)],
      ["Kienyeji Pellets", "v1", "Maize 45% · Wheat bran 28% · Sunflower cake 17% · Limestone 6% · Premix 4%", "14%", kes(1_960)],
      ["Hybrid Dairy Feed", "v3", "Maize germ 35% · Wheat bran 30% · Cotton seed cake 20% · Molasses 8% · Minerals 7%", "18%", kes(2_050)],
      ["Standard Dairy Feed", "v2", "Maize germ 40% · Wheat bran 35% · Sunflower cake 15% · Molasses 5% · Minerals 5%", "16%", kes(1_760)],
      ["Dairy Cube Feed", "v1", "Maize germ 38% · Wheat bran 30% · Cotton seed cake 18% · Molasses 8% · Minerals 6%", "17%", kes(1_980)],
    ],
  },
  {
    key: "production", title: "Production batches",
    intro: "Each batch: product, recipe, line, shift and bags made. Tap a batch number to trace a bag back to the farmer.",
    kpis: [["Bags today", "1,240"], ["Bags this week", "7,860"], ["Batches waiting for QC", "1"]],
    columns: ["Batch", "Date", "Shift", "Product", "Line", "Bags", "Supervisor", "Quality check"],
    rows: [
      [link("B-2026-1207-03", "/mill/trace"), "2026-12-07", "Day", "Broiler Starter Crumbs", "Line 1 (crumbler)", 320, "Peter Kamau", warn("Waiting")],
      [link("B-2026-1207-02", "/mill/trace"), "2026-12-07", "Day", "Layer Finisher", "Line 2 (mash)", 480, "Peter Kamau", ok("Passed")],
      [link("B-2026-1207-01", "/mill/trace"), "2026-12-07", "Night", "Standard Dairy Feed", "Line 2 (mash)", 440, "John Otieno", ok("Passed")],
      [link("B-2026-1206-04", "/mill/trace"), "2026-12-06", "Day", "Broiler Finisher Pellets", "Line 1 (pellet)", 400, "Peter Kamau", ok("Passed")],
      [link("B-2026-1206-03", "/mill/trace"), "2026-12-06", "Day", "Kienyeji Mash", "Line 2 (mash)", 360, "Peter Kamau", ok("Passed")],
      [link("B-2026-1206-02", "/mill/trace"), "2026-12-06", "Night", "Hybrid Dairy Feed", "Line 3 (cube)", 300, "John Otieno", ok("Passed")],
      [link("B-2026-1206-01", "/mill/trace"), "2026-12-06", "Night", "Layers Starter", "Line 2 (mash)", 380, "John Otieno", ok("Passed")],
    ],
  },
  {
    key: "machines", title: "Machines",
    intro: "Every machine on the floor: status, running hours, output and the next service. Operators report faults here.",
    kpis: [["Running", "5 of 6"], ["Downtime this week", "6.5 h"], ["Services due in 7 days", "2"]],
    columns: ["Machine", "Area", "Status", "Hours this week", "Output today", "Last service", "Next service", "Operator"],
    rows: [
      ["Hammer mill HM-1", "Grinding", ok("Running"), "52 h", "18.4 t", "2026-11-20", "2026-12-20", "John Otieno"],
      ["Hammer mill HM-2", "Grinding", ok("Running"), "47 h", "15.1 t", "2026-11-28", "2026-12-28", "John Otieno"],
      ["Mixer MX-1 (2 t)", "Mixing", ok("Running"), "55 h", "31 batches", "2026-11-15", "2026-12-15", "Peter Kamau"],
      ["Pellet mill PM-1", "Pelleting", ok("Running"), "44 h", "12.0 t", "2026-12-01", "2027-01-01", "John Otieno"],
      ["Pellet mill PM-2", "Pelleting", warn("Maintenance: die change"), "29 h", "-", "2026-12-07", "2026-12-08", "-"],
      ["Bagging line BG-1", "Bagging", ok("Running"), "56 h", "1,240 bags", "2026-11-30", "2026-12-30", "Mary Njeri"],
    ],
  },
  {
    key: "stock", title: "Finished goods store",
    intro: "Bags made and not yet sold or loaded, per product. Trucks for Mogadishu are loaded from here, oldest batch first.",
    kpis: [["Bags in store", "6,320"], ["Reserved for trucks", "1,200"], ["Value at cost", kes(14_820_000)]],
    columns: ["Product", "Bags in store", "Reserved for trucks", "Oldest batch", "Status"],
    rows: [
      ["Broiler Starter Crumbs 50kg", 620, 200, "B-2026-1203-02", ok("OK")],
      ["Broiler Grower 50kg", 540, 150, "B-2026-1202-01", ok("OK")],
      ["Broiler Finisher Pellets 50kg", 810, 200, "B-2026-1204-03", ok("OK")],
      ["Layers Starter 50kg", 410, 100, "B-2026-1206-01", ok("OK")],
      ["Layers Grower Pellets 50kg", 380, 0, "B-2026-1201-02", ok("OK")],
      ["Layer Finisher 50kg", 1_120, 300, "B-2026-1205-01", ok("OK")],
      ["Kienyeji Mash 50kg", 560, 0, "B-2026-1206-03", ok("OK")],
      ["Kienyeji Pellets 50kg", 140, 0, "B-2026-1129-02", warn("Low")],
      ["Hybrid Dairy Feed 50kg", 470, 100, "B-2026-1206-02", ok("OK")],
      ["Standard Dairy Feed 50kg", 900, 150, "B-2026-1207-01", ok("OK")],
      ["Dairy Cube Feed 50kg", 370, 0, "B-2026-1130-01", ok("OK")],
    ],
  },
  {
    key: "cargo", title: "Trucks to Mogadishu",
    intro: "Each truck gets a loading sheet made by the system. Mogadishu receives the same sheet, so nobody types it twice.",
    kpis: [["On the way", "2"], ["Bags on the way", "1,800"], ["Arrived this month", "3"]],
    columns: ["Loading sheet", "Date loaded", "Truck", "Driver", "Bags", "Products", "Status", "Expected"],
    rows: [
      ["LS-NGO-2026-0031", "2026-12-07", "KDC 882L", "Samuel Mutua", 1_200, "6 products", plain("Loading"), "2026-12-12"],
      ["LS-NGO-2026-0030", "2026-12-04", "KDB 456Y", "Samuel Mutua", 900, "5 products", warn("At Liboi border"), "2026-12-10"],
      ["LS-NGO-2026-0029", "2026-12-01", "KCZ 113T", "Joseph Kiptoo", 900, "4 products", plain("On the road"), "2026-12-08"],
      ["LS-NGO-2026-0028", "2026-11-24", "KDA 123X", "Samuel Mutua", 420, "9 products", ok("Received in Mogadishu"), "2026-12-01"],
      ["LS-NGO-2026-0027", "2026-11-17", "KDB 456Y", "Joseph Kiptoo", 1_000, "7 products", ok("Received in Mogadishu"), "2026-11-24"],
    ],
  },
  {
    key: "sales", title: "Sales in Kenya",
    intro: "Nairobi also sells to farmers and agrovets in Kenya. Same order, invoice and payment flow as Mogadishu, in KES.",
    kpis: [["Sales today", kes(845_000)], ["Sales this month", kes(9_870_000)], ["Customers owe", kes(1_215_000)]],
    columns: ["Invoice", "Date", "Customer", "Bags", "Total", "Paid"],
    rows: [
      ["INV-NGO-2026-0518", "2026-12-07", "Kajiado Agrovet", 120, kes(330_000), ok("M-Pesa")],
      ["INV-NGO-2026-0517", "2026-12-07", "Nairobi Hills Poultry", 80, kes(232_000), warn("Credit, 30 days")],
      ["INV-NGO-2026-0516", "2026-12-07", "Walk-in customer", 20, kes(57_000), ok("Cash")],
      ["INV-NGO-2026-0515", "2026-12-07", "Kitengela Dairy Co-op", 90, kes(226_000), ok("Bank")],
      ["INV-NGO-2026-0514", "2026-12-06", "Rongai Farm Supplies", 150, kes(405_000), warn("Credit, 14 days")],
      ["INV-NGO-2026-0513", "2026-12-06", "Isinya Kienyeji Farmers", 60, kes(150_000), ok("M-Pesa")],
    ],
  },
  {
    key: "invoices", title: "Invoices",
    intro: "Sales invoices from Nairobi, plus supplier invoices to pay. Each opens as a PDF and goes out on WhatsApp.",
    kpis: [["Open sales invoices", kes(1_215_000)], ["Supplier invoices due this week", kes(1_090_000)]],
    columns: ["Number", "Date", "Type", "Party", "Total", "Status"],
    rows: [
      ["INV-NGO-2026-0517", "2026-12-07", "Sales", "Nairobi Hills Poultry", kes(232_000), warn("Open")],
      ["INV-NGO-2026-0514", "2026-12-06", "Sales", "Rongai Farm Supplies", kes(405_000), warn("Open")],
      ["SUP-2026-0233", "2026-12-07", "Supplier", "Kiprono Farmers Group", kes(480_000), warn("Due 2026-12-14")],
      ["SUP-2026-0232", "2026-12-07", "Supplier", "Unga Feeds Supplies", kes(520_000), warn("Due 2026-12-10")],
      ["SUP-2026-0229", "2026-12-06", "Supplier", "Mombasa Marine Products", kes(390_000), ok("Paid")],
      ["TRF-2026-0030", "2026-12-04", "Transfer", "Henix Mogadishu (900 bags)", kes(2_160_000), plain("Internal")],
    ],
  },
  {
    key: "expenses", title: "Expenses",
    intro: "Running costs of the mill, with a photo of the receipt. Feeds the cost per bag and the monthly report.",
    kpis: [["This month", kes(3_964_000)], ["Biggest: electricity", kes(1_240_000)]],
    columns: ["Date", "Category", "Description", "Amount", "Paid by"],
    rows: [
      ["2026-12-07", "Electricity", "Kenya Power, November bill", kes(1_240_000), "Bank"],
      ["2026-12-06", "Fuel", "Diesel for generator, 400 L", kes(78_000), "M-Pesa"],
      ["2026-12-06", "Repairs", "Pellet die PM-2", kes(165_000), "Bank"],
      ["2026-12-05", "Packaging", "Printed 50 kg bags, 10,000 pcs", kes(420_000), "Bank"],
      ["2026-12-05", "Wages", "Casual loaders, week 49", kes(96_000), "M-Pesa"],
      ["2026-12-04", "Transport", "Truck to Mogadishu, LS-0030", kes(285_000), "Bank"],
      ["2026-12-03", "Lab", "Aflatoxin tests, 6 samples", kes(18_000), "M-Pesa"],
    ],
  },
];

/** One bag traced back: what the "trace a bag" screen shows. */
export const TRACE = {
  bag: "Broiler Starter Crumbs 50kg, sold in Mogadishu on 2026-12-07 (INV-MOG-2026-0001)",
  lot: "Lot MOG-0001 from loading sheet LS-NGO-2026-0028, truck KDA 123X",
  batch: "Batch B-2026-1122-02, made 2026-11-22, day shift, Line 1, supervisor Peter Kamau, QC passed (Grace Achieng)",
  inputs: [
    ["White maize", "1,040 kg", "GRN-NGO-2026-0371", "Kiprono Farmers Group, Eldoret"],
    ["Soya cake", "560 kg", "GRN-NGO-2026-0368", "Unga Feeds Supplies, Nairobi"],
    ["Fishmeal", "160 kg", "GRN-NGO-2026-0365", "Mombasa Marine Products"],
    ["Wheat bran", "120 kg", "GRN-NGO-2026-0370", "Nakuru Grain Traders"],
    ["Premix + limestone", "80 kg", "GRN-NGO-2026-0352", "Premix Africa Ltd, Athi River Minerals"],
  ],
};

export const section = (key: string) => SECTIONS.find((s) => s.key === key);
