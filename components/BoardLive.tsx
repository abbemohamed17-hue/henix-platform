"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const TZ = "Africa/Nairobi";

/** Big clock and date for the wall board, ticking every second. */
export function BoardClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the clock starts after hydration to avoid a server/client time mismatch
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  if (!now) return <div className="bd-clock" />;
  return (
    <div className="bd-clock">
      <b>{new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(now)}</b>
      <span>{new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: TZ }).format(now)}</span>
    </div>
  );
}

/** Re-reads the board from the server every `seconds`, and offers full screen for the TV. */
export function BoardRefresh({ seconds = 60 }: { seconds?: number }) {
  const router = useRouter();
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const t = setInterval(() => setLeft((s) => {
      if (s <= 1) { router.refresh(); return seconds; }
      return s - 1;
    }), 1000);
    return () => clearInterval(t);
  }, [router, seconds]);
  const full = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };
  return (
    <div className="bd-tools">
      <span>Updates in {left}s</span>
      <button type="button" onClick={full}>Full screen</button>
    </div>
  );
}
