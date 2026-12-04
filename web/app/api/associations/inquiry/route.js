import { callExpress, NextResponse, readJson } from "@/lib/express-proxy";

export async function POST(request) {
  const body = await readJson(request);
  const r = await callExpress(request, {
    method: "POST",
    path: "/associations/inquiry",
    body,
  });

  if (!r.ok) {
    const message = r.body?.error?.message || "Failed to submit association inquiry.";
    return NextResponse.json(
      { success: false, error: message, message, code: r.body?.error?.code },
      { status: r.status || 500 }
    );
  }

  return NextResponse.json(
    {
      success: true,
      data: r.body?.data ?? {},
      message: r.body?.message || "Partnership inquiry submitted.",
    },
    { status: r.status || 201 }
  );
}

