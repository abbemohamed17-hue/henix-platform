// The installed app must say plainly that it is offline, instead of the browser's error page,
// and must never show a cached screen with stale numbers.
import { expect, test } from "@playwright/test";

test("offline: a clear page instead of a browser error, and no cached screens", async ({ page, context }) => {
  await page.goto("/login");
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload(); // now controlled by the service worker
  await context.setOffline(true);
  await page.goto("/login").catch(() => {});
  await expect(page.locator("h1")).toHaveText("No internet connection");
  await expect(page.locator("body")).toContainText("Nothing was saved while you were offline");
  await page.goto("/stock").catch(() => {});
  await expect(page.locator("h1")).toHaveText("No internet connection");
  await context.setOffline(false);
});
