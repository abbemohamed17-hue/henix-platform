/** Which install help to show on this device. Pure, so it can be tested without a browser. */
export type InstallKind = "installed" | "ios" | "ios-other" | "android" | "desktop";

export function installKind(ua: string, standalone: boolean): InstallKind {
  if (standalone) return "installed";
  const iPadOS = /Macintosh/.test(ua) && /Mobile\//.test(ua); // iPadOS 13+ reports itself as a Mac
  if (/iPhone|iPad|iPod/.test(ua) || iPadOS) {
    // Since iOS 16.4 Chrome and Edge can also add to the home screen, but Safari is the sure way.
    return /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua) ? "ios-other" : "ios";
  }
  if (/Android/.test(ua)) return "android";
  return "desktop";
}
