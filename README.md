# Tuma SaaS starter

A Next.js App Router starter with TypeScript, Tailwind CSS, PostgreSQL, password authentication, signed cookie sessions, basic RBAC, and audit logging.

## Requirements

- Node.js 22.18+ (or a supported newer LTS)

## Setup

1. Link this directory to a Neon project with Postgres and Neon Auth enabled, then run `neon deploy`. The CLI pulls the Neon URLs into `.env` or `.env.local`.
2. Install dependencies with `npm install`.
3. Add `NEON_AUTH_COOKIE_SECRET` to the env file with `openssl rand -base64 32`.
4. Apply the application schema with `npm run db:init`.
5. Start the app with `npm run dev`.

The first account is a standard user. Existing bcrypt-backed accounts are moved to Neon Auth on their first successful login, retaining their application role. To grant platform admin access, promote an account explicitly in a trusted database session:

```sql
UPDATE users SET role = 'admin' WHERE email = 'admin@example.com';
```

The role change takes effect on the user's next request.

## Auth routes

- `POST /api/auth/register` creates a Neon Auth user and application profile.
- `POST /api/auth/login` signs in with Neon Auth and upgrades legacy bcrypt accounts on first successful login.
- `POST /api/auth/logout` ends the Neon Auth session.
- `GET /api/auth/session` returns the current safe user profile.

The browser form endpoints redirect on success and return JSON errors on failure. Neon Auth manages the HTTP-only session cookie. Protected pages re-check the session and current user role on the server; `proxy.ts` provides route redirects.

## Project layout

```text
db/schema.sql               PostgreSQL schema for users and audit logs
scripts/db-init.mjs         Loads Neon env files and applies the PostgreSQL schema
src/app/                    App Router pages and auth route handlers
src/components/             Shared UI components
src/lib/                    Database, Neon Auth, RBAC, audit, env validation
proxy.ts                    Neon Auth route protection
```

## Production hardening

This is a foundation, not a complete identity platform. Before production, add rate limiting and abuse monitoring, email verification and password reset flows, session revocation/rotation, CSRF protections appropriate to your deployment, operational secret management, migrations, and a tested account recovery process. Never expose the admin role through public registration or client-controlled input.
