import "server-only";
import QRCode from "qrcode";

/** A QR code as an inline SVG string. */
export const qrSvg = (text: string) => QRCode.toString(text, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#1F5132", light: "#ffffff" } });
