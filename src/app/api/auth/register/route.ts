import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { writeAuditLog } from "@/lib/audit";
import { auth } from "@/lib/auth/server";
import { createAuthUserProfile } from "@/lib/auth";

const inputSchema = z.object({ name: z.string().trim().min(1).max(100), email: z.string().trim().email().max(254), password: z.string().min(12).max(128) });

export async function POST(request: Request) {
  const form = await request.formData();
  const parsed = inputSchema.safeParse({ name: form.get("name"), email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return NextResponse.json({ error: "Please provide a valid name, email, and password (12–128 characters)." }, { status: 400 });

  const { name, password } = parsed.data;
  const email = parsed.data.email.toLowerCase();

  const existing = await db.query("SELECT 1 FROM users WHERE lower(email) = $1", [email]);
  if (existing.rowCount) return NextResponse.json({ error: "An account with that email already exists." }, { status: 409 });

  const { data, error } = await auth.signUp.email({ name, email, password });
  if (error) {
    const status = error.status >= 500 ? 503 : error.status === 409 ? 409 : 400;
    return NextResponse.json({ error: status === 503 ? "Authentication service is temporarily unavailable." : "Unable to create an account with that email." }, { status });
  }

  const user = data.user;
  const profile = await createAuthUserProfile({ id: user.id, email: user.email, name: user.name });
  await writeAuditLog({ actorUserId: profile.id, action: "auth.register", resourceType: "user", resourceId: profile.id, ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(), userAgent: request.headers.get("user-agent") ?? undefined });
  return NextResponse.redirect(new URL("/dashboard", request.url), 303);
}
