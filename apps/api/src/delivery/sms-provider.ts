import { createHmac, timingSafeEqual } from 'node:crypto';
import { getApiEnv } from '../common/env';

export type SmsSendRequest = { destination: string; content: string; deliveryId: string };
export type SmsSendResult = { providerReference: string; status: 'sending' | 'sent' | 'delivered' | 'failed' };
export type SmsProviderError = Error & { kind: 'transient' | 'permanent' | 'unknown' | 'quota_exhausted'; safeCode: string };
export interface SmsProvider { send(request: SmsSendRequest): Promise<SmsSendResult> }
export const SMS_PROVIDER = Symbol('SMS_PROVIDER');
export type DeliveryChannel = 'sms' | 'whatsapp' | 'email';
export type ChannelProvider = { channel: DeliveryChannel; send(request: SmsSendRequest): Promise<SmsSendResult> };

function providerError(kind: SmsProviderError['kind'], safeCode: string): SmsProviderError {
  return Object.assign(new Error('SMS provider request did not complete.'), { kind, safeCode });
}

/** Minimal Twilio Programmable Messaging adapter; credentials remain in the API process. */
export class TwilioSmsProvider implements SmsProvider, ChannelProvider {
  readonly channel = 'sms' as const;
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

function metaError(kind: SmsProviderError['kind'], safeCode: string): SmsProviderError {
  return Object.assign(new Error('WhatsApp provider request did not complete.'), { kind, safeCode });
}

/** Meta WhatsApp Cloud API text-message adapter. No templates or media are sent here. */
export class MetaWhatsAppProvider implements ChannelProvider {
  readonly channel = 'whatsapp' as const;

  async send(request: SmsSendRequest): Promise<SmsSendResult> {
    const env = getApiEnv();
    const { META_WHATSAPP_ACCESS_TOKEN: token, META_WHATSAPP_PHONE_NUMBER_ID: phoneId, META_WHATSAPP_API_VERSION: version } = env;
    if (!token || !phoneId) throw metaError('permanent', 'provider_not_configured');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const response = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
        method: 'POST', signal: controller.signal,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: request.destination.replace(/^\+/, ''), type: 'text', text: { preview_url: false, body: request.content } }),
      });
      if (!response.ok) {
        if (response.status === 429) throw metaError('transient', 'http_429');
        if (response.status >= 500) throw metaError('unknown', `http_${response.status}`);
        throw metaError('permanent', `http_${response.status}`);
      }
      const result = await response.json() as { messages?: Array<{ id?: unknown; message_status?: unknown }> };
      const message = result.messages?.[0];
      if (typeof message?.id !== 'string' || !/^wamid\./.test(message.id)) throw metaError('unknown', 'invalid_provider_response');
      return { providerReference: message.id, status: message.message_status === 'accepted' ? 'sending' : 'sending' };
    } catch (error) {
      if (error instanceof Error && 'kind' in error) throw error;
      throw metaError('unknown', error instanceof Error && error.name === 'AbortError' ? 'provider_timeout' : 'provider_unavailable');
    } finally { clearTimeout(timer); }
  }
}

export const WHATSAPP_PROVIDER = Symbol('WHATSAPP_PROVIDER');

export function verifyMetaWebhookSignature(appSecret: string, rawBody: Buffer, signature: string): boolean {
  if (!/^sha256=[a-fA-F0-9]{64}$/.test(signature)) return false;
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  const left = Buffer.from(expected); const right = Buffer.from(signature);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Twilio's documented form webhook signature: base64 HMAC-SHA1 over URL and sorted params. */
export function verifyTwilioSignature(authToken: string, signature: string, exactUrl: string, params: Record<string, string>): boolean {
  if (!signature || signature.length > 256) return false;
  const canonical = exactUrl + Object.keys(params).sort().map((key) => key + params[key]).join('');
  const expected = createHmac('sha1', authToken).update(canonical).digest('base64');
  const left = Buffer.from(expected); const right = Buffer.from(signature);
  return left.length === right.length && timingSafeEqual(left, right);
}
