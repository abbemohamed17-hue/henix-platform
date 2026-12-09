// Renders the PNG app icons from public/icon.svg (run: node scripts/make-icons.mjs).
// Android needs 192 and 512 PNGs to offer "Install app"; iPhone needs a 180 PNG for the home screen.
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const svg = readFileSync(new URL("../public/icon.svg", import.meta.url), "utf8");
// Full-bleed square (no rounded corners): iOS and Android masks round it themselves.
const square = svg.replace(/<rect width="512" height="512" rx="96"/, '<rect width="512" height="512"');
const out = [
  ["icon-192.png", 192, svg], ["icon-512.png", 512, svg],
  ["maskable-512.png", 512, square], ["apple-touch-icon.png", 180, square],
];
const browser = await chromium.launch();
for (const [name, size, src] of out) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<html><body style="margin:0;background:transparent">${src.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body></html>`);
  await page.screenshot({ path: new URL(`../public/icons/${name}`, import.meta.url).pathname, omitBackground: true });
  await page.close();
}
await browser.close();
