import type { NextRequest } from "next/server";
import { handleC2B } from "@/lib/mpesa-webhook";

// Daraja C2B confirmation callback (secret in the x-henix-key header or ?key=). Safaricom itself calls
// /api/paybill/<secret>/confirmation, because registered URLs may not contain "mpesa". See lib/mpesa.ts.
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  return handleC2B(req, "confirmation");
}
