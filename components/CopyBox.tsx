"use client";
import { useState } from "react";

export function CopyBox({ text, rows = 1 }: { text: string; rows?: number }) {
  const [done, setDone] = useState(false);
  return (
    <div>
      {rows > 1 ? <textarea readOnly rows={rows} value={text} style={{ width: "100%", fontFamily: "monospace", fontSize: ".8rem" }} />
        : <input readOnly value={text} style={{ width: "100%" }} />}
      <button type="button" className="btn small secondary" style={{ marginTop: 6 }}
        onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 2000); })}>
        {done ? "Copied ✓" : "Copy"}
      </button>
    </div>
  );
}
