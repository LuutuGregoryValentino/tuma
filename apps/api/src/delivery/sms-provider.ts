import { createHmac, timingSafeEqual } from 'node:crypto';
import { getApiEnv } from '../common/env';

export type SmsSendRequest = { destination: string; content: string; deliveryId: string };
export type SmsSendResult = { providerReference: string; status: 'sending' | 'sent' | 'delivered' | 'failed' };
export type SmsProviderError = Error & { kind: 'transient' | 'permanent' | 'unknown'; safeCode: string };
export interface SmsProvider { send(request: SmsSendRequest): Promise<SmsSendResult> }
export const SMS_PROVIDER = Symbol('SMS_PROVIDER');

function providerError(kind: SmsProviderError['kind'], safeCode: string): SmsProviderError {
  return Object.assign(new Error('SMS provider request did not complete.'), { kind, safeCode });
}

/** Minimal Twilio Programmable Messaging adapter; credentials remain in the API process. */
export class TwilioSmsProvider implements SmsProvider {
  async send(request: SmsSendRequest): Promise<SmsSendResult> {
    const env = getApiEnv();
    const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, SMS_STATUS_CALLBACK_URL: callback } = env;
    if (!sid || !token || (!env.TWILIO_FROM && !env.TWILIO_MESSAGING_SERVICE_SID) || !callback) {
      throw providerError('permanent', 'provider_not_configured');
    }
    const payload = new URLSearchParams({ To: request.destination, Body: request.content });
    if (env.TWILIO_MESSAGING_SERVICE_SID) payload.set('MessagingServiceSid', env.TWILIO_MESSAGING_SERVICE_SID);
    else payload.set('From', env.TWILIO_FROM!);
    const callbackUrl = new URL(callback);
    callbackUrl.searchParams.set('deliveryId', request.deliveryId);
    payload.set('StatusCallback', callbackUrl.toString());
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 12_000);
    try {
      const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: 'POST', signal: abort.signal,
        headers: { authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
        body: payload,
      });
      if (!response.ok) {
        if (response.status === 429) throw providerError('transient', 'http_429');
        if (response.status >= 500) throw providerError('unknown', `http_${response.status}`);
        throw providerError('permanent', `http_${response.status}`);
      }
      const result = await response.json() as { sid?: unknown; status?: unknown };
      if (typeof result.sid !== 'string' || !/^SM[a-fA-F0-9]{32}$/.test(result.sid) || typeof result.status !== 'string'
        || !['queued','accepted','scheduled','sending','sent','delivered','failed','undelivered'].includes(result.status)) throw providerError('unknown', 'invalid_provider_response');
      const status = result.status === 'delivered' ? 'delivered' : ['failed','undelivered'].includes(result.status) ? 'failed' : result.status === 'sent' ? 'sent' : 'sending';
      return { providerReference: result.sid, status };
    } catch (error) {
      if (error instanceof Error && 'kind' in error) throw error;
      // A timeout/network interruption may happen after Twilio accepted the request.
      throw providerError('unknown', error instanceof Error && error.name === 'AbortError' ? 'provider_timeout' : 'provider_unavailable');
    } finally { clearTimeout(timer); }
  }
}

/** Twilio's documented form webhook signature: base64 HMAC-SHA1 over URL and sorted params. */
export function verifyTwilioSignature(authToken: string, signature: string, exactUrl: string, params: Record<string, string>): boolean {
  if (!signature || signature.length > 256) return false;
  const canonical = exactUrl + Object.keys(params).sort().map((key) => key + params[key]).join('');
  const expected = createHmac('sha1', authToken).update(canonical).digest('base64');
  const left = Buffer.from(expected); const right = Buffer.from(signature);
  return left.length === right.length && timingSafeEqual(left, right);
}
