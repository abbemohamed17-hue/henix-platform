import { randomUUID } from "node:crypto";

/** A one-time key made when the form is shown. The database creates the record once per key,
 *  so a double tap or a retry on a weak connection cannot create a second sale or payment. */
export function RequestKey() {
  return <input type="hidden" name="request_id" value={randomUUID()} />;
}
