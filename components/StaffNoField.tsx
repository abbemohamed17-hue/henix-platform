/** Staff number field on stock forms: who took the bags out, loaded the truck or ran the batch. */
export function StaffNoField({ label = "Staff number of who handled it" }: { label?: string }) {
  return (
    <div className="field" style={{ maxWidth: 260 }}>
      <label>{label}</label>
      <input name="staff_no" required autoCapitalize="characters" placeholder="e.g. EMP-0007" />
    </div>
  );
}
