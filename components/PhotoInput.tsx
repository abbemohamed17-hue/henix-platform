"use client";

/** Photo of a paper receipt. Large phone photos are made smaller (max 1600 px, JPEG) before they are sent. */
export function PhotoInput({ name = "photo", label = "Photo of the receipt (optional)", accept = "image/jpeg,image/png,application/pdf" }:
  { name?: string; label?: string; accept?: string }) {
  async function shrink(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget;
    const file = input.files?.[0];
    if (!file || !file.type.startsWith("image/") || file.size < 900_000) return;
    try {
      const img = await createImageBitmap(file);
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.8));
      if (!blob) return;
      const dt = new DataTransfer();
      dt.items.add(new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }));
      input.files = dt.files;
    } catch { /* keep the original file; the server checks the size */ }
  }
  return (
    <div className="field"><label>{label}</label>
      <input type="file" name={name} accept={accept} capture="environment" onChange={shrink} />
    </div>
  );
}
