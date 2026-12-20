import { z } from 'zod';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

function loadRootEnvironment() {
  // This file is two directories below the repository root. Resolve from its
  // own location so starting the API from apps/api behaves the same as from root.
  const repositoryRoot = resolve(__dirname, '../../../..');
  const envFile = resolve(repositoryRoot, '.env');
  const localEnvFile = resolve(repositoryRoot, '.env.local');

  // Load local first: process.loadEnvFile preserves variables already present
  // in process.env, so the later base file cannot replace local or shell values.
  if (existsSync(localEnvFile)) process.loadEnvFile(localEnvFile);
  if (existsSync(envFile)) process.loadEnvFile(envFile);
}

loadRootEnvironment();

const schema = z.object({
  DATABASE_URL: z.string().url(),
  INTERNAL_ASSERTION_PUBLIC_KEY: z.string().min(1),
  INTERNAL_ASSERTION_ISSUER: z.string().default('tuma-next-bff'),
  INTERNAL_ASSERTION_AUDIENCE: z.string().default('tuma-api'),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  GEMINI_API_KEY: z.preprocess((value) => typeof value === 'string' && value.trim() === '' ? undefined : value, z.string().min(1).optional()),
  GEMINI_MODEL: z.string().regex(/^[a-zA-Z0-9.-]{1,80}$/).default('gemini-3.5-flash-lite'),
});

export function getApiEnv() {
  return schema.parse({
    DATABASE_URL: process.env.DATABASE_URL,
    INTERNAL_ASSERTION_PUBLIC_KEY: process.env.INTERNAL_ASSERTION_PUBLIC_KEY,
    INTERNAL_ASSERTION_ISSUER: process.env.INTERNAL_ASSERTION_ISSUER,
    INTERNAL_ASSERTION_AUDIENCE: process.env.INTERNAL_ASSERTION_AUDIENCE,
    PORT: process.env.API_PORT ?? process.env.PORT,
    CORS_ORIGIN: process.env.API_CORS_ORIGIN,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GEMINI_MODEL: process.env.GEMINI_MODEL,
  });
}
