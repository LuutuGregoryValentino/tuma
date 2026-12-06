import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "@/lib/db";
import { writeAuditLog } from "@/lib/audit";
import { auth } from "@/lib/auth/server";
import { createAuthUserProfile, getUserById } from "@/lib/auth";

const inputSchema = z.object({ email: z.string().trim().email().max(254), password: z.string().min(1).max(128) });
const invalidCredentials = () => NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
const authUnavailable = () => NextResponse.json({ error: "Authentication service is temporarily unavailable." }, { status: 503 });

export async function POST(request: Request) {
  const form = await request.formData();
  const parsed = inputSchema.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return NextResponse.json({ error: "Invalid email or password." }, { status: 400 });

  const email = parsed.data.email.toLowerCase();
  const existingResult = await db.query<{ id: string; name: string; password_hash: string | null; auth_user_id: string | null }>(
    "SELECT id, name, password_hash, auth_user_id FROM users WHERE lower(email) = $1",
    [email],
  );
  const existing = existingResult.rows[0];
  const signInResult = await auth.signIn.email({ email, password: parsed.data.password });
  if (signInResult.error && signInResult.error.status >= 500) return authUnavailable();

  let profile;
  if (existing && !existing.auth_user_id) {
    const legacyPasswordMatches = existing.password_hash
      ? await bcrypt.compare(parsed.data.password, existing.password_hash)
      : false;
    if (!legacyPasswordMatches) {
      if (!signInResult.error) {
        const { error } = await auth.signOut();
        if (error) throw new Error(`Neon Auth sign-out failed with HTTP ${error.status}.`);
      }
      return invalidCredentials();
    }

    let user;
    if (signInResult.error) {
      const signUpResult = await auth.signUp.email({ email, name: existing.name, password: parsed.data.password });
      if (signUpResult.error) {
        return signUpResult.error.status >= 500 ? authUnavailable() : invalidCredentials();
      }
      user = signUpResult.data.user;
    } else {
      user = signInResult.data.user;
    }

    const linked = await db.query<{ id: string }>(
      "UPDATE users SET auth_user_id = $1, password_hash = NULL WHERE id = $2 AND auth_user_id IS NULL RETURNING id",
      [user.id, existing.id],
    );
    profile = linked.rows[0] ?? await getUserById(user.id);
    if (!profile) throw new Error("Neon Auth account could not be linked to its application profile.");
  } else {
    if (signInResult.error) return invalidCredentials();
    const user = signInResult.data.user;
    if (existing?.auth_user_id && existing.auth_user_id !== user.id) {
      const { error } = await auth.signOut();
      if (error) throw new Error(`Neon Auth sign-out failed with HTTP ${error.status}.`);
      return invalidCredentials();
    }
    profile = existing ? await getUserById(user.id) : await createAuthUserProfile(user);
    if (!profile) throw new Error("Neon Auth account has no application profile.");
  }

  await writeAuditLog({ actorUserId: profile.id, action: "auth.login", resourceType: "user", resourceId: profile.id, ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim(), userAgent: request.headers.get("user-agent") ?? undefined });
  return NextResponse.redirect(new URL("/dashboard", request.url), 303);
}
