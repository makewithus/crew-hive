/** ./admin/approve — thin proxy to the shared Express backend (no business logic, no Firestore access). */
import { proxy, readJson, digits, NextResponse, callExpress, legacyError } from "../../../../lib/express-proxy.js";

export const dynamic = "force-dynamic";

// Admin approval now requires a verified admin token (the previous route had no authentication at all).
export async function POST(request) {
  const { id, role, action } = await readJson(request);
  const cleanId = digits(id);
  if (!cleanId || !role || !action) {
    return NextResponse.json({ success: false, error: "Missing valid id, role, or action" }, { status: 400 });
  }
  if (role === "organizer" || role === "employer") {
    const me = await callExpress(request, { path: "/auth/me" });
    if (!me.ok) return legacyError(me);
    const callerRole = me.body?.data?.role;
    if (callerRole !== "admin" && callerRole !== "super_admin") {
      return NextResponse.json({ success: false, error: "Admin access required." }, { status: 403 });
    }
    return NextResponse.json({ success: true, status: "approved" }); // recruiters are approved at signup
  }
  const verb = action === "approve" ? "approve" : "reject";
  return proxy(request, { method: "POST", path: `/admin/profiles/${cleanId}/${verb}`, map: () => ({ success: true, status: verb === "approve" ? "approved" : "rejected" }) });
}
