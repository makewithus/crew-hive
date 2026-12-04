/**
 * Next.js webhook boundary for MSG91 / WhatsApp Business API.
 * Forwards GET verification and raw POST payloads + signature headers directly
 * to Express /api/v1/whatsapp/webhook without local business logic or token bypasses.
 */
import { NextResponse } from "next/server";

const EXPRESS_BASE = () =>
  (
    process.env.EXPRESS_API_URL ||
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    "http://localhost:4000"
  ).replace(/\/$/, "");

export async function GET(request) {
  const url = new URL(request.url);
  const qs = url.search || "";
  try {
    const upstream = await fetch(`${EXPRESS_BASE()}/api/v1/whatsapp/webhook${qs}`, {
      method: "GET",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    });
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") || "text/plain; charset=utf-8",
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, error: "Webhook upstream unavailable" },
      { status: 502 }
    );
  }
}

export async function POST(request) {
  let rawBody = "";
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request body" }, { status: 400 });
  }

  const headers = {
    "Content-Type": request.headers.get("content-type") || "application/json",
    "X-Client": "web-webhook",
  };
  const sig = request.headers.get("x-signature");
  if (sig) headers["x-signature"] = sig;
  const hubSig = request.headers.get("x-hub-signature-256");
  if (hubSig) headers["x-hub-signature-256"] = hubSig;
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) headers["x-forwarded-for"] = fwd;

  try {
    const upstream = await fetch(`${EXPRESS_BASE()}/api/v1/whatsapp/webhook`, {
      method: "POST",
      headers,
      body: rawBody,
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    const text = await upstream.text();
    return new NextResponse(text, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") || "application/json",
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, error: "Webhook upstream unavailable" },
      { status: 502 }
    );
  }
}
