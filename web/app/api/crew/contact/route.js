import { proxy, digits, NextResponse } from "../../../../lib/express-proxy.js";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const id = digits(new URL(request.url).searchParams.get("id"));
  if (!id) {
    return NextResponse.json({ success: false, error: "Crew ID is required." }, { status: 400 });
  }
  return proxy(request, {
    method: "GET",
    path: `/crew/${id}/contact`,
    map: (d) => ({ success: true, data: d }),
  });
}

