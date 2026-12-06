import { NextResponse } from "next/server";
import { writeAuditLog } from "@/lib/audit";
import { auth } from "@/lib/auth/server";
import { getCurrentAppUser } from "@/lib/auth";

export async function POST(request: Request) {
  const user = await getCurrentAppUser();
  if (user) await writeAuditLog({ actorUserId: user.id, action: "auth.logout", resourceType: "user", resourceId: user.id });
  const { error } = await auth.signOut();
  if (error) throw new Error(`Neon Auth sign-out failed with HTTP ${error.status}.`);
  return NextResponse.redirect(new URL("/", request.url), 303);
}
