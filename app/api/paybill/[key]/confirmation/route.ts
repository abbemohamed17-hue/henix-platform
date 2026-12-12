import type { NextRequest } from "next/server";
import { handleC2B } from "@/lib/mpesa-webhook";

// Daraja C2B confirmation callback, the URL registered with Safaricom (scripts/mpesa-register.mjs).
// The secret is the path segment. Off unless MPESA_ENABLED=1. See lib/mpesa.ts.
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  return handleC2B(req, "confirmation", key);
}
