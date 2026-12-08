/** Shown at once while a page loads on a slow connection. */
export default function Loading() {
  return (
    <main style={{ padding: 16 }} aria-busy="true">
      <p className="muted">Loading…</p>
    </main>
  );
}
