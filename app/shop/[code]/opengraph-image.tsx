import { ImageResponse } from "next/og";

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
const UP = "https://henixgroup.co.ke/wp-content/uploads/2024/01/";

// The picture WhatsApp, Facebook and others show when the shop link is shared.
export default async function OG() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#1F5132", color: "#fff", padding: 60, fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", width: 640 }}>
          <div style={{ display: "flex", background: "#fff", borderRadius: 16, padding: "10px 18px", width: 260 }}>
            <img src={`${UP}henix-green.png`} height={70} alt="" />
          </div>
          <div style={{ fontSize: 64, fontWeight: 800, marginTop: 36, lineHeight: 1.1 }}>Order animal feed online</div>
          <div style={{ fontSize: 34, marginTop: 18, color: "#F2C14E" }}>Henix Feeds · Mogadishu</div>
          <div style={{ fontSize: 28, marginTop: 18, opacity: 0.9 }}>Poultry · Layers · Kienyeji · Dairy — delivery or pickup</div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <img src={`${UP}Broiler-Starter-Crumbs.jpeg`} width={220} height={300} style={{ objectFit: "contain", background: "#fff", borderRadius: 16 }} alt="" />
          <img src={`${UP}Hybrid-Dairy-Mash.jpeg`} width={220} height={300} style={{ objectFit: "contain", background: "#fff", borderRadius: 16 }} alt="" />
        </div>
      </div>
    ),
    size,
  );
}
