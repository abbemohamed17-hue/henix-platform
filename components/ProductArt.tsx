// Illustrated feed bag for a product. No image files: the bag colour and animal
// come from the product name, the size label from bag_size_kg.

type Look = { color: string; band: string; animal: string; kind: string };

const LOOKS: [RegExp, Look][] = [
  [/broiler.*start/i, { color: "#F9C784", band: "#B5541C", animal: "🐥", kind: "Broiler starter" }],
  [/broiler.*grow/i, { color: "#F4A259", band: "#B5541C", animal: "🐔", kind: "Broiler grower" }],
  [/broiler/i, { color: "#EE8A45", band: "#9A3F10", animal: "🍗", kind: "Broiler finisher" }],
  [/chick|layers? start/i, { color: "#F6D365", band: "#C98A0B", animal: "🐣", kind: "Layer chicks" }],
  [/layers? grow|grower/i, { color: "#E9C46A", band: "#8C6A12", animal: "🐔", kind: "Layer grower" }],
  [/layer/i, { color: "#FBE7A1", band: "#A67C00", animal: "🥚", kind: "Laying hens" }],
  [/kienyeji/i, { color: "#E8B98A", band: "#7A4A1E", animal: "🐓", kind: "Kienyeji" }],
  [/dairy|cow|cattle/i, { color: "#BFD7EA", band: "#2F5D7C", animal: "🐄", kind: "Dairy cattle" }],
  [/camel/i, { color: "#E3C9A8", band: "#8A5A2B", animal: "🐪", kind: "Camels" }],
  [/goat|sheep/i, { color: "#CDE5C1", band: "#3F7A3A", animal: "🐐", kind: "Goats & sheep" }],
];
const DEFAULT: Look = { color: "#DDE5D8", band: "#1F5132", animal: "🌾", kind: "Feed" };

export const productLook = (name: string): Look => LOOKS.find(([re]) => re.test(name))?.[1] ?? DEFAULT;

// Real bag photos from Henix's own website (henixgroup.co.ke media library).
const UP = "https://henixgroup.co.ke/wp-content/uploads/2024/01/";
const PHOTOS: [RegExp, string][] = [
  [/broiler starter/i, "Broiler-Starter-Crumbs.jpeg"],
  [/broiler finisher/i, "Broiler-Finisher-Pellets.jpeg"],
  [/layers? starter/i, "Layer-Starter-Crumbs.jpeg"],
  [/layers? grower/i, "Layer-Grower-Pellets.jpeg"],
  [/layers? finisher/i, "Layer-Finisher-Mash.jpeg"],
  [/kienyeji mash/i, "Kienyeji-Mash.jpeg"],
  [/kienyeji pellets/i, "kienyeji-pellets-new.jpg"],
  [/hybrid dairy/i, "Hybrid-Dairy-Mash.jpeg"],
  [/standard dairy/i, "Standard-Dairy-Feed.jpeg"],
  [/dairy cube/i, "Dairy-Cube-Feed.jpeg"],
];
export const productPhoto = (name: string) => {
  const f = PHOTOS.find(([re]) => re.test(name))?.[1];
  return f ? UP + f : null;
};

export function ProductArt({ name, kg, size = 96 }: { name: string; kg: number | string; size?: number }) {
  const photo = productPhoto(name);
  if (photo) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={photo} alt={name} width={size} height={Math.round(size * 1.15)} loading="lazy"
      style={{ objectFit: "contain", borderRadius: 8, background: "#fff" }} />;
  }
  const l = productLook(name);
  const short = name.replace(/\s*\d+\s*kg$/i, "");
  return (
    <svg width={size} height={size * 1.15} viewBox="0 0 100 115" role="img" aria-label={`${short} ${Number(kg)} kg`}>
      {/* bag body */}
      <path d="M18 14 Q50 4 82 14 L88 104 Q50 112 12 104 Z" fill={l.color} stroke={l.band} strokeWidth="2" />
      {/* stitched top */}
      <path d="M18 14 Q50 4 82 14" fill="none" stroke={l.band} strokeWidth="3" strokeDasharray="3 3" />
      {/* brand band */}
      <rect x="16" y="20" width="68" height="14" fill={l.band} />
      <text x="50" y="30.5" textAnchor="middle" fontSize="9" fontWeight="800" fill="#fff" letterSpacing="2">HENIX</text>
      {/* animal */}
      <text x="50" y="68" textAnchor="middle" fontSize="30">{l.animal}</text>
      {/* weight badge */}
      <circle cx="74" cy="90" r="12" fill="#fff" stroke={l.band} strokeWidth="2" />
      <text x="74" y="93.5" textAnchor="middle" fontSize="9" fontWeight="800" fill={l.band}>{Number(kg)}kg</text>
      <text x="34" y="93" textAnchor="middle" fontSize="6.5" fontWeight="700" fill={l.band}>{l.kind.toUpperCase()}</text>
    </svg>
  );
}
