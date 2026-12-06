import "server-only";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { auth } from "@/lib/auth/server";

export type AppUser = {
  id: string;
  authUserId: string;
  email: string;
  name: string;
  role: "user" | "admin";
};

export async function getUserById(authUserId: string): Promise<AppUser | null> {
  const result = await db.query<AppUser>(
    'SELECT id, auth_user_id AS "authUserId", email, name, role FROM users WHERE auth_user_id = $1',
    [authUserId],
  );
  return result.rows[0] ?? null;
}

export async function createAuthUserProfile(user: { id: string; email: string; name: string }) {
  const result = await db.query<AppUser>(
    `INSERT INTO users (name, email, password_hash, auth_user_id)
     VALUES ($1, $2, NULL, $3)
     RETURNING id, auth_user_id AS "authUserId", email, name, role`,
    [user.name, user.email.toLowerCase(), user.id],
  );
  return result.rows[0];
}

export async function getCurrentAppUser(): Promise<AppUser | null> {
  const { data, error } = await auth.getSession();
  if (error) throw new Error(`Neon Auth session lookup failed with HTTP ${error.status}.`);
  if (!data?.user) return null;
  return getUserById(data.user.id);
}

export async function requireUser() {
  const user = await getCurrentAppUser();
  if (!user) redirect("/login");
  return { userId: user.authUserId, role: user.role };
}

export async function requireAdmin() {
  const session = await requireUser();
  if (session.role !== "admin") redirect("/dashboard");
  return session;
}
