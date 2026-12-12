import { logContact } from "@/app/(app)/crm/actions";
import { KIND_LABEL, OUTCOME_LABEL } from "@/lib/crm";
import { SubmitButton } from "./SubmitButton";

/** Log a call / WhatsApp / visit / note with a quick follow-up choice. Works without JavaScript. */
export function CrmContactForm({ customerId, backTo, compact }: { customerId: string; backTo: string; compact?: boolean }) {
  return (
    <form action={logContact} className="contact-form">
      <input type="hidden" name="customer_id" value={customerId} />
      <input type="hidden" name="back" value={backTo} />
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <div className="field" style={{ minWidth: 120 }}><label>How</label>
          <select name="kind" defaultValue="call">
            {Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        <div className="field" style={{ minWidth: 140 }}><label>Result</label>
          <select name="outcome" defaultValue="">
            <option value="">—</option>
            {Object.entries(OUTCOME_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select></div>
        <div className="field" style={{ minWidth: 140 }}><label>Remind me</label>
          <select name="in_days" defaultValue="0">
            <option value="0">No reminder</option>
            <option value="1">Tomorrow</option>
            <option value="3">In 3 days</option>
            <option value="7">In a week</option>
            <option value="14">In 2 weeks</option>
            <option value="30">In a month</option>
          </select></div>
        {!compact && <div className="field" style={{ minWidth: 140 }}><label>…or on a date</label><input type="date" name="follow_up_on" /></div>}
      </div>
      <div className="field"><label>Note</label>
        <input name="body" maxLength={1000} placeholder="e.g. wants 50 bags Layers Mash on Friday" /></div>
      <SubmitButton className="btn small">Save</SubmitButton>
    </form>
  );
}
