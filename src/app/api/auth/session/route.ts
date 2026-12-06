import { NextResponse } from "next/server";
import { getCurrentAppUser } from "@/lib/auth";

export async function GET() {
  const user = await getCurrentAppUser();
  if (!user) return NextResponse.json({ user: null }, { status: 401, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json(
    { user: { id: user.id, email: user.email, name: user.name, role: user.role } },
    { headers: { "Cache-Control": "no-store" } },
  );
}
