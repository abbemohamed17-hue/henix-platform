import { describe, expect, it } from "vitest";
import { checkPhoto, driverMessage, groupByArea, loadSheet, NO_AREA, photoKind } from "@/lib/trips";

describe("trip helpers", () => {
  it("knows JPG and PNG by their first bytes only", () => {
    expect(photoKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpg");
    expect(photoKind(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("png");
    expect(photoKind(new Uint8Array([0x25, 0x50, 0x44, 0x46]))).toBeNull(); // PDF
    expect(photoKind(new Uint8Array([0x3c, 0x73, 0x76, 0x67]))).toBeNull(); // <svg
  });

  it("refuses empty, too large and wrong photos", () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    expect(checkPhoto(1000, jpg)).toEqual({ ext: "jpg" });
    expect(checkPhoto(0, jpg)).toHaveProperty("error");
    expect(checkPhoto(5 * 1024 * 1024, jpg)).toHaveProperty("error");
    expect(checkPhoto(1000, new Uint8Array([1, 2, 3]))).toHaveProperty("error");
  });

  it("groups by area, ignoring case and spaces, no area last", () => {
    const g = groupByArea([{ a: "Hodan" }, { a: null }, { a: " hodan " }, { a: "Bondhere" }], (x) => x.a);
    expect(g.map((x) => [x.area, x.items.length])).toEqual([["Bondhere", 1], ["Hodan", 2], [NO_AREA, 1]]);
  });

  it("sums bags per product for the load sheet", () => {
    expect(loadSheet([{ product: "Layers", bags: 2 }, { product: "Dairy", bags: 3 }, { product: "Layers", bags: 5 }]))
      .toEqual({ lines: [{ product: "Dairy", bags: 3 }, { product: "Layers", bags: 7 }], total: 10 });
  });

  it("writes the driver message with the link and no money", () => {
    const m = driverMessage({ branch: "Mogadishu", number: "DR-MOG-2026-0001", date: "12 Dec", stops: 3, bags: 40, url: "https://x/trip/abc", driver: "Ali" });
    expect(m).toContain("https://x/trip/abc");
    expect(m).toContain("3 drops, 40 bags");
    expect(m).not.toMatch(/\$|USD|price/);
  });
});
