import { createPublicKey } from 'node:crypto';
import { jwtVerify } from 'jose';

export async function verifyInternalAssertion(
  token: string,
  publicKeyPem: string,
  issuer: string,
  audience: string,
) {
  const key = createPublicKey(publicKeyPem);
  const { payload } = await jwtVerify(token, key, {
    algorithms: ['EdDSA'],
    issuer,
    audience,
    maxTokenAge: '60 seconds',
    clockTolerance: 0,
  });
  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw new Error('Assertion subject is missing.');
  }
  return { authUserId: payload.sub };
}
