import { proxy } from "../../../../lib/express-proxy.js";

export const dynamic = "force-dynamic";

export async function GET(request) {
  return proxy(request, { method: "GET", path: "/auth/me", map: (d) => ({ success: true, data: d }) });
}

