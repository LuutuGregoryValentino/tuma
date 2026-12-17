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
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
});

export function getApiEnv() {
  return schema.parse({
    DATABASE_URL: process.env.DATABASE_URL,
    PORT: process.env.API_PORT ?? process.env.PORT,
    CORS_ORIGIN: process.env.API_CORS_ORIGIN,
  });
}
