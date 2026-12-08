import Link from "next/link";

export default function NotFound() {
  return (
    <main style={{ maxWidth: 480, margin: "10vh auto", padding: 16 }}>
      <div className="card">
        <h1>Page not found</h1>
        <p>This page does not exist, or the link is old. If someone sent you the link, ask them for a new one.</p>
        <Link className="btn accent" href="/">Go to start</Link>
      </div>
    </main>
  );
}
