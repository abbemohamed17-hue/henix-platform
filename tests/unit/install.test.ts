import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { installKind } from "@/lib/install";
import manifest from "@/app/manifest";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const IPHONE_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1";
const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; SM-A146B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
const PC = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

describe("install help per device", () => {
  it("picks the right steps", () => {
    expect(installKind(IPHONE, false)).toBe("ios");
    expect(installKind(IPHONE_CHROME, false)).toBe("ios-other");
    expect(installKind(IPAD, false)).toBe("ios");
    expect(installKind(ANDROID, false)).toBe("android");
    expect(installKind(PC, false)).toBe("desktop");
    expect(installKind(MAC, false)).toBe("desktop");
  });
  it("says installed when running from the home screen", () => {
    expect(installKind(ANDROID, true)).toBe("installed");
    expect(installKind(IPHONE, true)).toBe("installed");
  });
});

describe("web app manifest", () => {
  const m = manifest();
  it("is installable: standalone, start url, PNG icons 192 and 512, a maskable icon", () => {
    expect(m.display).toBe("standalone");
    expect(m.start_url).toBe("/");
    const png = (m.icons ?? []).filter((i) => i.type === "image/png");
    expect(png.map((i) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(png.some((i) => i.purpose === "maskable")).toBe(true);
  });
  it("every icon file exists and is a PNG of the stated size", () => {
    for (const i of m.icons ?? []) {
      const path = `public${i.src}`;
      expect(existsSync(path), path).toBe(true);
      if (i.type !== "image/png") continue;
      const b = readFileSync(path);
      expect(b.subarray(1, 4).toString()).toBe("PNG");
      const [w, h] = [b.readUInt32BE(16), b.readUInt32BE(20)];
      expect(`${w}x${h}`).toBe(i.sizes);
    }
    expect(existsSync("public/icons/apple-touch-icon.png")).toBe(true);
  });
  it("the install page and icons are reachable without a login", () => {
    const proxy = readFileSync("proxy.ts", "utf8");
    expect(proxy).toContain("/^\\/install$/");
    expect(proxy).toContain("/^\\/icon/");
  });
});
