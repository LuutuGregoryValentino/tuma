import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportSPKI, SignJWT } from 'jose';
import { AuthenticationGuard } from '../dist/auth/authentication.guard.js';

let privateKey;
let publicKey;
const config = {
  issuer: 'tuma-next-bff',
  audience: 'tuma-api',
};
const profile = { id: 'app-user-1', authUserId: 'neon-user-1', role: 'admin' };

async function makeToken({ subject = profile.authUserId, expiresAt } = {}) {
  const token = new SignJWT({})
    .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
    .setIssuer(config.issuer)
    .setAudience(config.audience)
    .setSubject(subject)
    .setIssuedAt();
  if (expiresAt !== undefined) token.setExpirationTime(expiresAt);
  else token.setExpirationTime('60s');
  return token.sign(privateKey);
}

function executionContext(token) {
  const request = { headers: token ? { authorization: `Bearer ${token}` } : {} };
  return {
    request,
    context: { switchToHttp: () => ({ getRequest: () => request }) },
  };
}

async function newGuard() {
  const database = { findUserByAuthId: async () => profile };
  return new AuthenticationGuard(database);
}

test.before(async () => {
  const pair = await generateKeyPair('EdDSA');
  privateKey = pair.privateKey;
  publicKey = await exportSPKI(pair.publicKey);
  process.env.INTERNAL_ASSERTION_PUBLIC_KEY = Buffer.from(publicKey).toString('base64');
  process.env.INTERNAL_ASSERTION_ISSUER = config.issuer;
  process.env.INTERNAL_ASSERTION_AUDIENCE = config.audience;
  process.env.DATABASE_URL = 'postgresql://test:test@localhost/test';
});

test('accepts valid short-lived assertion and loads DB role', async () => {
  const token = await makeToken();
  const guard = await newGuard();
  const { context, request } = executionContext(token);
  assert.equal(await guard.canActivate(context), true);
  assert.deepEqual(request.user, profile);
});

test('rejects a signature from a different key', async () => {
  const token = await makeToken();
  process.env.INTERNAL_ASSERTION_PUBLIC_KEY = Buffer.from(await exportSPKI((await generateKeyPair('EdDSA')).publicKey)).toString('base64');
  const guard = await newGuard();
  const { context } = executionContext(token);
  await assert.rejects(guard.canActivate(context), { status: 401 });
  process.env.INTERNAL_ASSERTION_PUBLIC_KEY = Buffer.from(publicKey).toString('base64');
});

test('rejects expired assertion', async () => {
  const token = await makeToken({ expiresAt: 946684800 });
  const guard = await newGuard();
  const { context } = executionContext(token);
  await assert.rejects(guard.canActivate(context), { status: 401 });
});

test('rejects unauthenticated request', async () => {
  const guard = await newGuard();
  const { context } = executionContext(undefined);
  await assert.rejects(guard.canActivate(context), { status: 401 });
});
