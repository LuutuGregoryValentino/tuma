import { getApiEnv } from '../common/env';
import type { ChannelProvider, SmsSendRequest, SmsSendResult, SmsProviderError } from './sms-provider';

export type EmailSendRequest = SmsSendRequest & { subject: string };
export interface EmailProvider extends ChannelProvider { readonly channel: 'email'; readonly providerName: 'brevo' | 'smtp2go'; sendEmail(request: EmailSendRequest): Promise<SmsSendResult>; getMonthlyCycle?(): Promise<{used:number;limit:number;start:Date;end:Date}>; }
export const EMAIL_PROVIDERS = Symbol('EMAIL_PROVIDERS');
function failure(kind: SmsProviderError['kind'], safeCode: string) { return Object.assign(new Error('Email provider request did not complete.'), { kind, safeCode }); }
function isQuota(code: string, message: string) {
  return /(?:quota|credits?)[\s_-]{0,4}(?:limit|exhaust(?:ed|ion)|reached|exceeded)|(?:daily|monthly)[\s_-]+(?:limit|quota)[\s\S]{0,30}(?:reached|exceed|exhaust)|(?:reached|exceed|exhaust)[\s\S]{0,30}(?:quota|credits?)/i.test(`${code} ${message}`);
}
async function providerFetch(url: string, init: RequestInit) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 12000);
  try { return await fetch(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timer); }
}

export class BrevoEmailProvider implements EmailProvider {
  readonly channel = 'email' as const; readonly providerName = 'brevo' as const;
  async sendEmail(request: EmailSendRequest): Promise<SmsSendResult> {
    const env = getApiEnv(); if (!env.BREVO_API_KEY || !env.EMAIL_FROM_ADDRESS) throw failure('permanent', 'provider_not_configured');
    try {
      const response = await providerFetch('https://api.brevo.com/v3/smtp/email', { method: 'POST',
        headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { name: env.EMAIL_FROM_NAME ?? 'Tuma', email: env.EMAIL_FROM_ADDRESS }, to: [{ email: request.destination }], subject: request.subject, textContent: request.content, headers: { 'X-Tuma-Delivery-ID': request.deliveryId } }) });
      const data = await response.json().catch(() => ({})) as { messageId?: unknown; code?: unknown; message?: unknown };
      if (!response.ok) {
        const code = typeof data.code === 'string' ? data.code : '';
        const message = typeof data.message === 'string' ? data.message : '';
        if (isQuota(code, message)) throw failure('quota_exhausted' as SmsProviderError['kind'], 'quota_exhausted');
        if (response.status === 429) throw failure('transient', 'http_429');
        if (response.status >= 500) throw failure('unknown', `http_${response.status}`);
        throw failure('permanent', `http_${response.status}`);
      }
      if (typeof data.messageId !== 'string' || !data.messageId) throw failure('unknown', 'invalid_provider_response');
      return { providerReference: data.messageId, status: 'sending' };
    } catch (error) { if (error instanceof Error && 'kind' in error) throw error; throw failure('unknown', error instanceof Error && error.name === 'AbortError' ? 'provider_timeout' : 'provider_unavailable'); }
  }
  send(request: SmsSendRequest) { return this.sendEmail({ ...request, subject: '' }); }
}

export class Smtp2GoEmailProvider implements EmailProvider {
  readonly channel = 'email' as const; readonly providerName = 'smtp2go' as const;
  async getMonthlyCycle() {
    const env = getApiEnv(); if (!env.SMTP2GO_API_KEY) throw failure('permanent', 'provider_not_configured');
    const response = await providerFetch('https://api.smtp2go.com/v3/stats/email_cycle', { method: 'POST', headers: { 'X-Smtp2go-Api-Key': env.SMTP2GO_API_KEY, 'content-type': 'application/json', accept: 'application/json' }, body: '{}' });
    if (!response.ok) throw failure(response.status >= 500 ? 'unknown' : 'permanent', `quota_api_http_${response.status}`);
    const root = await response.json() as Record<string, unknown>; const data = root.data && typeof root.data === 'object' ? root.data as Record<string, unknown> : root;
    const used = Number(data.emails_sent ?? data.emails_used ?? data.sent);
    const limit = Number(data.email_limit ?? data.emails_allowed ?? data.limit);
    const dateValue = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? new Date(value) : new Date(Number.NaN);
    const start = dateValue(data.start_date ?? data.period_start); const end = dateValue(data.end_date ?? data.period_end);
    if (!Number.isFinite(used) || !Number.isFinite(limit) || !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) throw failure('unknown', 'quota_api_invalid_response');
    return { used, limit, start, end };
  }
  async sendEmail(request: EmailSendRequest): Promise<SmsSendResult> {
    const env = getApiEnv(); if (!env.SMTP2GO_API_KEY || !env.EMAIL_FROM_ADDRESS) throw failure('permanent', 'provider_not_configured');
    let response: Response;
    try { response = await providerFetch('https://api.smtp2go.com/v3/email/send', { method: 'POST', headers: { 'X-Smtp2go-Api-Key': env.SMTP2GO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: `${env.EMAIL_FROM_NAME ?? 'Tuma'} <${env.EMAIL_FROM_ADDRESS}>`, to: [request.destination], subject: request.subject, text_body: request.content, custom_headers: [{ header: 'X-Tuma-Delivery-ID', value: request.deliveryId }] }) });
    } catch (error) { throw failure('unknown', error instanceof Error && error.name === 'AbortError' ? 'provider_timeout' : 'provider_unavailable'); }
    const root = await response.json().catch(() => ({})) as Record<string, unknown>; const data = root.data && typeof root.data === 'object' ? root.data as Record<string, unknown> : root;
    if (!response.ok || (Number(data.succeeded) === 0 && Number(data.failed) > 0)) {
      const detail = `${root.error_code ?? data.error_code ?? ''} ${root.message ?? data.message ?? ''} ${Array.isArray(data.failures) ? JSON.stringify(data.failures) : ''}`;
      if (isQuota(String(root.error_code ?? data.error_code ?? ''), detail)) throw failure('quota_exhausted' as SmsProviderError['kind'], 'quota_exhausted');
      if (response.status === 429) throw failure('transient', 'http_429');
      if (response.status >= 500) throw failure('unknown', `http_${response.status}`);
      throw failure('permanent', `http_${response.status || 400}`);
    }
    const reference = data.email_id ?? data.message_id ?? data.id;
    if (typeof reference !== 'string' || !reference) throw failure('unknown', 'invalid_provider_response');
    return { providerReference: reference, status: 'sending' };
  }
  send(request: SmsSendRequest) { return this.sendEmail({ ...request, subject: '' }); }
}
