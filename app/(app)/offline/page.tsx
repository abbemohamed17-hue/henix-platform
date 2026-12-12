import { Shell } from "@/components/Shell";
import { OfflineList } from "@/components/offline/OfflineList";
import { offlineLabels } from "@/components/offline/labels";
import { ctx } from "@/lib/session";

// The list of sales and payments saved on this phone. The list itself lives in the phone
// (IndexedDB), so this page only renders the frame; the service worker keeps a copy for offline use.
export default async function OfflinePage() {
  const c = await ctx({ roles: ["owner", "sales_clerk"] });
  return (
    <Shell ctx={c} title={c.t("offline.title")} back="/counter">
      <p className="muted">{c.t("offline.intro")}</p>
      <OfflineList userId={c.me.id} labels={offlineLabels(c.t)} />
    </Shell>
  );
}
