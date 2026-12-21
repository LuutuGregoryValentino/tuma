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

const optionalText = (value: unknown) => typeof value === 'string' && value.trim() === '' ? undefined : value;

const schema = z.object({
  DATABASE_URL: z.string().url(),
  INTERNAL_ASSERTION_PUBLIC_KEY: z.string().min(1),
  INTERNAL_ASSERTION_ISSUER: z.string().default('tuma-next-bff'),
  INTERNAL_ASSERTION_AUDIENCE: z.string().default('tuma-api'),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  GEMINI_API_KEY: z.preprocess((value) => typeof value === 'string' && value.trim() === '' ? undefined : value, z.string().min(1).optional()),
  GEMINI_MODEL: z.string().regex(/^[a-zA-Z0-9.-]{1,80}$/).default('gemini-3.5-flash-lite'),
  SMS_PROVIDER: z.enum(['twilio']).default('twilio'),
  TWILIO_ACCOUNT_SID: z.preprocess(optionalText, z.string().regex(/^AC[a-fA-F0-9]{32}$/).optional()),
  TWILIO_AUTH_TOKEN: z.preprocess(optionalText, z.string().min(1).optional()),
  TWILIO_FROM: z.preprocess(optionalText, z.string().regex(/^(?:\+[1-9]\d{7,14}|[A-Za-z][A-Za-z0-9 ]{1,10})$/).optional()),
  TWILIO_MESSAGING_SERVICE_SID: z.preprocess(optionalText, z.string().regex(/^MG[a-fA-F0-9]{32}$/).optional()),
  SMS_STATUS_CALLBACK_URL: z.preprocess(optionalText, z.string().url().refine((value) => new URL(value).protocol === 'https:', 'SMS status callback URL must use HTTPS.').optional()),
  META_WHATSAPP_ACCESS_TOKEN: z.preprocess(optionalText, z.string().min(1).optional()),
  META_WHATSAPP_PHONE_NUMBER_ID: z.preprocess(optionalText, z.string().regex(/^\d{5,30}$/).optional()),
  META_WHATSAPP_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v25.0'),
  META_WHATSAPP_VERIFY_TOKEN: z.preprocess(optionalText, z.string().min(16).optional()),
  META_WHATSAPP_APP_SECRET: z.preprocess(optionalText, z.string().min(1).optional()),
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
    SMS_PROVIDER: process.env.SMS_PROVIDER,
    TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID,
    TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN,
    TWILIO_FROM: process.env.TWILIO_FROM,
    TWILIO_MESSAGING_SERVICE_SID: process.env.TWILIO_MESSAGING_SERVICE_SID,
    SMS_STATUS_CALLBACK_URL: process.env.SMS_STATUS_CALLBACK_URL,
    META_WHATSAPP_ACCESS_TOKEN: process.env.META_WHATSAPP_ACCESS_TOKEN,
    META_WHATSAPP_PHONE_NUMBER_ID: process.env.META_WHATSAPP_PHONE_NUMBER_ID,
    META_WHATSAPP_API_VERSION: process.env.META_WHATSAPP_API_VERSION,
    META_WHATSAPP_VERIFY_TOKEN: process.env.META_WHATSAPP_VERIFY_TOKEN,
    META_WHATSAPP_APP_SECRET: process.env.META_WHATSAPP_APP_SECRET,
  });
}
