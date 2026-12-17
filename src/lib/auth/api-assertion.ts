import 'server-only';
import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';

const schema = z.object({
  INTERNAL_ASSERTION_PRIVATE_KEY: z.string().min(1),
  INTERNAL_ASSERTION_ISSUER: z.string().default('tuma-next-bff'),
  INTERNAL_ASSERTION_AUDIENCE: z.string().default('tuma-api'),
  API_INTERNAL_URL: z.string().url().default('http://localhost:4000'),
});

let signingKey: ReturnType<typeof importPKCS8> | undefined;

export async function createApiAssertion(authUserId: string) {
  const config = schema.parse({
    INTERNAL_ASSERTION_PRIVATE_KEY: process.env.INTERNAL_ASSERTION_PRIVATE_KEY,
    INTERNAL_ASSERTION_ISSUER: process.env.INTERNAL_ASSERTION_ISSUER,
    INTERNAL_ASSERTION_AUDIENCE: process.env.INTERNAL_ASSERTION_AUDIENCE,
    API_INTERNAL_URL: process.env.API_INTERNAL_URL,
  });
  signingKey ??= importPKCS8(
    Buffer.from(config.INTERNAL_ASSERTION_PRIVATE_KEY, 'base64').toString('utf8'),
    'EdDSA',
  );

  return new SignJWT({})
    .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
    .setIssuer(config.INTERNAL_ASSERTION_ISSUER)
    .setAudience(config.INTERNAL_ASSERTION_AUDIENCE)
    .setSubject(authUserId)
    .setIssuedAt()
    .setExpirationTime('60s')
    .sign(await signingKey);
}

export function getInternalApiUrl() {
  return schema.parse({
    INTERNAL_ASSERTION_PRIVATE_KEY: process.env.INTERNAL_ASSERTION_PRIVATE_KEY,
    INTERNAL_ASSERTION_ISSUER: process.env.INTERNAL_ASSERTION_ISSUER,
    INTERNAL_ASSERTION_AUDIENCE: process.env.INTERNAL_ASSERTION_AUDIENCE,
    API_INTERNAL_URL: process.env.API_INTERNAL_URL,
  }).API_INTERNAL_URL;
}
