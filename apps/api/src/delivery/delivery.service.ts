import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { QueryResultRow } from 'pg';
import { DatabaseService } from '../database/database.service';
import { TrustSafetyService } from '../trust-safety/trust-safety.service';
import type { ChannelProvider, SmsSendResult } from './sms-provider';
import { SMS_PROVIDER, WHATSAPP_PROVIDER } from './sms-provider';
import { EMAIL_PROVIDERS, type EmailProvider } from './email-providers';
import { Inject } from '@nestjs/common';
import { getApiEnv } from '../common/env';

type Candidate = { contactId: string; firstName: string | null; lastName: string | null; phone: string | null; state: string | null; archived: boolean; suppressed: boolean; assigned: boolean };
type Queryer = { query<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }> };
function zonedBoundary(value:string,zone:string){const [date,time]=value.split(' ');const [y,m,d]=date.split('-').map(Number);const [h,min]=time.split(':').map(Number);let utc=Date.UTC(y,m-1,d,h,min);for(let i=0;i<2;i++){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(utc));const got=Object.fromEntries(parts.map(p=>[p.type,p.value]));const desired=Date.UTC(y,m-1,d,h,min);const actual=Date.UTC(Number(got.year),Number(got.month)-1,Number(got.day),Number(got.hour),Number(got.minute));utc+=desired-actual;}return new Date(utc);}
function nextMonthBoundary(year:string,month:string,zone:string){const date=new Date(Date.UTC(Number(year),Number(month),1));return zonedBoundary(`${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}-01 00:00`,zone);}
function nextDayBoundary(year:string,month:string,day:string,zone:string){const date=new Date(Date.UTC(Number(year),Number(month)-1,Number(day)+1));return zonedBoundary(`${date.getUTCFullYear()}-${String(date.getUTCMonth()+1).padStart(2,'0')}-${String(date.getUTCDate()).padStart(2,'0')} 00:00`,zone);}
const mask = (value: string | null) => value ? value.includes('@') ? `${value.slice(0, 2)}•••@${value.split('@')[1]}` : `${value.slice(0, 4)}••••${value.slice(-2)}` : null;
export const smsExclusionReasons = (row: Candidate) => [
  !row.assigned ? 'Not assigned to SMS' : null, row.archived ? 'Contact is archived' : null,
  !row.phone ? 'No valid phone number' : null, row.state !== 'opted_in' ? (row.state === 'opted_out' ? 'SMS consent withdrawn' : 'SMS consent not confirmed') : null,
  row.suppressed ? 'Recipient is suppressed for SMS' : null,
].filter(Boolean) as string[];
export const whatsappExclusionReasons = (row: Candidate) => [
  !row.assigned ? 'Not assigned to WhatsApp' : null, row.archived ? 'Contact is archived' : null,
  !row.phone ? 'No valid phone number' : null, row.state !== 'opted_in' ? (row.state === 'opted_out' ? 'WhatsApp consent withdrawn' : 'WhatsApp consent not confirmed') : null,
  row.suppressed ? 'Recipient is suppressed for WhatsApp' : null,
].filter(Boolean) as string[];
export const emailExclusionReasons = (row: Candidate) => [
  !row.assigned ? 'Not assigned to email' : null, row.archived ? 'Contact is archived' : null,
  !row.phone ? 'No valid email address' : null, row.state !== 'opted_in' ? (row.state === 'opted_out' ? 'Email consent withdrawn' : 'Email consent not confirmed') : null,
  row.suppressed ? 'Recipient is suppressed for email' : null,
].filter(Boolean) as string[];

export function deliveryFailureDisposition(kind: string, attemptCount: number, maxAttempts = 4) {
  if (kind === 'transient' && attemptCount < maxAttempts) return 'retry' as const;
  return kind === 'unknown' ? 'unknown' as const : 'failed' as const;
}

export function shouldAdvanceDeliveryStatus(current: string, incoming: string) {
  const rank: Record<string, number> = { queued: 0, sending: 1, unknown: 1, sent: 2, failed: 3, delivered: 4 };
  return current !== 'delivered' && (rank[incoming] ?? -1) >= (rank[current] ?? 0);
}
export function shouldFallbackEmailProvider(errorKind: string) { return errorKind === 'quota_exhausted'; }

@Injectable()
export class DeliveryService {
  constructor(private readonly database: DatabaseService, private readonly trustSafety: TrustSafetyService,
    @Inject(SMS_PROVIDER) private readonly smsProvider: ChannelProvider, @Inject(WHATSAPP_PROVIDER) private readonly whatsappProvider: ChannelProvider,
    @Inject(EMAIL_PROVIDERS) private readonly emailProviders: EmailProvider[]) {}

  async preview(ownerUserId: string, campaignId: string, channel: 'sms' | 'whatsapp' | 'email' = 'sms') {
    const result = await this.database.query<{ channel: boolean; message: string | null; subject: string | null }>(
      `SELECT $3=ANY(c.channels) AS channel, m.content AS message, m.subject FROM campaigns c
       LEFT JOIN campaign_messages m ON m.campaign_id=c.id AND m.owner_user_id=c.owner_user_id AND m.channel=$3
       WHERE c.id=$1 AND c.owner_user_id=$2`, [campaignId, ownerUserId, channel]);
    const campaign = result.rows[0]; if (!campaign) throw new NotFoundException('Campaign not found.');
    const recipients = await this.candidates(this.database, ownerUserId, campaignId, channel);
    const reasons = channel === 'sms' ? smsExclusionReasons : channel === 'whatsapp' ? whatsappExclusionReasons : emailExclusionReasons;
    const eligible = recipients.filter((row) => reasons(row).length === 0);
    const maxCharacters = channel === 'sms' ? 1600 : channel === 'whatsapp' ? 4096 : 100000;
    return { channelEnabled: campaign.channel, messageValid: Boolean(campaign.message?.trim() && campaign.message.trim().length <= maxCharacters && (channel !== 'email' || campaign.subject?.trim())), messageCharacters: campaign.message?.trim().length ?? 0,
      estimatedMessageCount: eligible.length, eligible: eligible.map((row) => ({ contactId: row.contactId, name: [row.firstName, row.lastName].filter(Boolean).join(' ') || 'Unnamed contact', destination: mask(row.phone) })),
      excluded: recipients.filter((row) => reasons(row).length > 0).map((row) => ({ contactId: row.contactId, name: [row.firstName, row.lastName].filter(Boolean).join(' ') || 'Unnamed contact', destination: mask(row.phone), reasons: reasons(row) })) };
  }

  async dispatch(ownerUserId: string, campaignId: string, confirmed: boolean, channel: 'sms' | 'whatsapp' | 'email' = 'sms') {
    if (!confirmed) throw new BadRequestException('Explicit dispatch confirmation is required.');
    const env = getApiEnv();
    if (channel === 'sms' && (!env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN || (!env.TWILIO_FROM && !env.TWILIO_MESSAGING_SERVICE_SID) || !env.SMS_STATUS_CALLBACK_URL)) throw new ServiceUnavailableException('SMS provider is not configured.');
    if (channel === 'whatsapp' && (!env.META_WHATSAPP_ACCESS_TOKEN || !env.META_WHATSAPP_PHONE_NUMBER_ID || !env.META_WHATSAPP_VERIFY_TOKEN || !env.META_WHATSAPP_APP_SECRET)) throw new ServiceUnavailableException('WhatsApp provider is not configured.');
    if (channel === 'email' && (!env.BREVO_API_KEY || !env.SMTP2GO_API_KEY || !env.EMAIL_FROM_ADDRESS)) throw new ServiceUnavailableException('Email providers and sender configuration are required.');
    const policy = await this.trustSafety.evaluateDispatchAuthorization(ownerUserId, campaignId);
    if (!policy.authorized) throw new ForbiddenException(`Campaign cannot dispatch: ${policy.reason}.`);
    return this.database.transaction(async (client) => {
      const campaignResult = await client.query<{ channels: string[]; content: string | null; status: string; riskHeld: boolean; updatedAt: Date; accountStatus: string; riskAllows: boolean }>(
        `SELECT c.channels, m.content, c.status, c.risk_held AS "riskHeld", c.updated_at AS "updatedAt", u.account_status AS "accountStatus",
          EXISTS(SELECT 1 FROM campaign_risk_assessments a WHERE a.campaign_id=c.id AND a.owner_user_id=c.owner_user_id
            AND a.campaign_updated_at=c.updated_at AND a.recommended_action='allow' AND NOT a.is_held) AS "riskAllows"
         FROM campaigns c JOIN users u ON u.id=c.owner_user_id
         LEFT JOIN campaign_messages m ON m.campaign_id=c.id AND m.owner_user_id=c.owner_user_id AND m.channel=$3
         WHERE c.id=$1 AND c.owner_user_id=$2 FOR UPDATE OF c`, [campaignId, ownerUserId, channel]);
      const campaign = campaignResult.rows[0]; if (!campaign) throw new NotFoundException('Campaign not found.');
      if (campaign.status !== 'draft' || campaign.accountStatus !== 'active' || campaign.riskHeld || !campaign.riskAllows) throw new ForbiddenException('A current allowed risk assessment and active sender status are required.');
      const maxCharacters = channel === 'sms' ? 1600 : channel === 'whatsapp' ? 4096 : 100000;
      if (!campaign.channels.includes(channel) || !campaign.content?.trim() || campaign.content.trim().length > maxCharacters) throw new BadRequestException(`The campaign needs a valid ${channel} channel and message of at most ${maxCharacters} characters.`);
      const candidates = await this.candidates(client, ownerUserId, campaignId, channel);
      const reasons = channel === 'sms' ? smsExclusionReasons : channel === 'whatsapp' ? whatsappExclusionReasons : emailExclusionReasons;
      const eligible = candidates.filter((row) => reasons(row).length === 0);
      if (!eligible.length) throw new BadRequestException(`No currently eligible ${channel} recipients are assigned.`);
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO sms_deliveries(campaign_id,owner_user_id,contact_id,channel,destination,subject,message_content,provider)
         SELECT $1,$2,x.contact_id,$3,x.phone,$4,$5,$6 FROM unnest($7::uuid[],$8::text[]) AS x(contact_id,phone)
         ON CONFLICT (campaign_id,contact_id,channel) DO NOTHING RETURNING id`,
        [campaignId, ownerUserId, channel, channel === 'email' ? (await client.query<{subject: string}>('SELECT subject FROM campaign_messages WHERE campaign_id=$1 AND owner_user_id=$2 AND channel=$3',[campaignId,ownerUserId,channel])).rows[0]?.subject ?? '' : null, campaign.content.trim(), channel === 'sms' ? 'twilio' : channel === 'whatsapp' ? 'meta_whatsapp' : 'brevo', eligible.map((r) => r.contactId), eligible.map((r) => r.phone)]);
      if (inserted.rowCount !== eligible.length) throw new ConflictException('This campaign has already queued one or more of these recipients.');
      await client.query(`INSERT INTO sms_delivery_events(delivery_id,event_type) SELECT id,'queued' FROM sms_deliveries WHERE campaign_id=$1 AND owner_user_id=$2 AND id=ANY($3::uuid[])`, [campaignId, ownerUserId, inserted.rows.map((row) => row.id)]);
      return { queued: inserted.rowCount, excluded: candidates.filter((row) => reasons(row).length).map((row) => ({ contactId: row.contactId, reasons: reasons(row) })) };
    });
  }

  async progress(ownerUserId: string, campaignId: string, channel: 'sms' | 'whatsapp' | 'email' = 'sms') {
    const exists = await this.database.query('SELECT 1 FROM campaigns WHERE id=$1 AND owner_user_id=$2', [campaignId, ownerUserId]);
    if (!exists.rowCount) throw new NotFoundException('Campaign not found.');
    const [counts, rows, events] = await Promise.all([
      this.database.query<{ status: string; count: number }>('SELECT status,count(*)::int AS count FROM sms_deliveries WHERE campaign_id=$1 AND owner_user_id=$2 AND channel=$3 GROUP BY status', [campaignId, ownerUserId, channel]),
      this.database.query('SELECT id,status,provider,attempt_count AS "attemptCount",provider_reference IS NOT NULL AS "providerAccepted",queued_at AS "queuedAt",sent_at AS "sentAt",delivered_at AS "deliveredAt",failed_at AS "failedAt" FROM sms_deliveries WHERE campaign_id=$1 AND owner_user_id=$2 AND channel=$3 ORDER BY queued_at DESC LIMIT 100', [campaignId, ownerUserId, channel]),
      this.database.query('SELECT e.delivery_id AS "deliveryId",e.event_type AS status,e.safe_detail AS detail,e.occurred_at AS "occurredAt" FROM sms_delivery_events e JOIN sms_deliveries d ON d.id=e.delivery_id WHERE d.campaign_id=$1 AND d.owner_user_id=$2 AND d.channel=$3 ORDER BY e.occurred_at DESC,e.id DESC LIMIT 200', [campaignId, ownerUserId, channel]),
    ]);
    return { counts: Object.fromEntries(counts.rows.map((r) => [r.status, r.count])), deliveries: rows.rows, events: events.rows };
  }

  async claim() {
    return this.database.transaction(async (client) => {
      const result = await client.query<{ id: string; destination: string; content: string; subject: string | null; attemptCount: number; channel: 'sms' | 'whatsapp' | 'email'; provider: string }>(
        `SELECT id,destination,message_content AS content,subject,channel,provider,attempt_count AS "attemptCount" FROM sms_deliveries
         WHERE status IN ('queued','quota_exhausted') AND next_attempt_at<=now() ORDER BY queued_at,id FOR UPDATE SKIP LOCKED LIMIT 1`);
      const row = result.rows[0]; if (!row) return null;
      await client.query(`UPDATE sms_deliveries SET status='sending',attempt_count=attempt_count+1,sending_at=now(),updated_at=now() WHERE id=$1`, [row.id]);
      await client.query(`INSERT INTO sms_delivery_events(delivery_id,event_type) VALUES($1,'sending')`, [row.id]);
      return { ...row, attemptCount: row.attemptCount + 1 };
    });
  }

  async markAbandonedUnknown() {
    await this.database.transaction(async (client) => {
      const rows = await client.query<{ id: string }>(`UPDATE sms_deliveries SET status='unknown',updated_at=now()
        WHERE status='sending' AND sending_at < now()-interval '2 minutes' RETURNING id`);
      for (const row of rows.rows) await client.query(`INSERT INTO sms_delivery_events(delivery_id,event_type,safe_detail) VALUES($1,'unknown','worker_interrupted_provider_result_uncertain')`, [row.id]);
    });
  }

  async processOne() {
    const job = await this.claim(); if (!job) return false;
    if (job.channel === 'email') return this.processEmail(job);
    try {
      const provider = job.channel === 'whatsapp' ? this.whatsappProvider : this.smsProvider;
      if (provider.channel !== job.channel) throw Object.assign(new Error('Provider unavailable.'), { kind: 'permanent', safeCode: 'provider_channel_mismatch' });
      const sent = await provider.send({ destination: job.destination, content: job.content, deliveryId: job.id });
      await this.database.transaction(async (client) => {
        await client.query(`UPDATE sms_deliveries SET provider_reference=$2,status=CASE WHEN status='sending' THEN $3 ELSE status END,
          sent_at=CASE WHEN status='sending' AND $3 IN ('sent','delivered') THEN now() ELSE sent_at END,
          delivered_at=CASE WHEN status='sending' AND $3='delivered' THEN now() ELSE delivered_at END,
          failed_at=CASE WHEN status='sending' AND $3='failed' THEN now() ELSE failed_at END,updated_at=now() WHERE id=$1`, [job.id, sent.providerReference, sent.status]);
        await client.query(`INSERT INTO sms_delivery_events(delivery_id,event_type) VALUES($1,$2)`, [job.id, sent.status]);
      });
    } catch (error) {
      const kind = error && typeof error === 'object' && 'kind' in error ? String((error as { kind: unknown }).kind) : 'unknown';
      const safeCode = error && typeof error === 'object' && 'safeCode' in error ? String((error as { safeCode: unknown }).safeCode).slice(0, 100) : 'provider_error';
      await this.database.transaction(async (client) => {
        if (deliveryFailureDisposition(kind, job.attemptCount) === 'retry') {
          const delay = Math.min(60 * 60, 30 * (2 ** (job.attemptCount - 1)));
          await client.query(`UPDATE sms_deliveries SET status='queued',next_attempt_at=now()+($2*interval '1 second'),updated_at=now() WHERE id=$1 AND status='sending'`, [job.id, delay]);
          await client.query(`INSERT INTO sms_delivery_events(delivery_id,event_type,safe_detail) VALUES($1,'retry_scheduled',$2)`, [job.id, safeCode]);
        } else {
          const status = deliveryFailureDisposition(kind, job.attemptCount);
          await client.query(`UPDATE sms_deliveries SET status=$2,failed_at=CASE WHEN $2='failed' THEN now() ELSE failed_at END,updated_at=now() WHERE id=$1 AND status='sending'`, [job.id, status]);
          await client.query(`INSERT INTO sms_delivery_events(delivery_id,event_type,safe_detail) VALUES($1,$2,$3)`, [job.id, status, safeCode]);
        }
      });
    }
    return true;
  }

  private async processEmail(job: { id: string; destination: string; content: string; subject: string | null; attemptCount: number; provider: string }) {
    const brevo = this.emailProviders.find((p) => p.providerName === 'brevo');
    const smtp = this.emailProviders.find((p) => p.providerName === 'smtp2go');
    if (!brevo || !smtp) throw new Error('Email providers are not registered.');
    const quota = (await import('../common/env')).getApiEnv();
    const now = new Date(); const zone = quota.DELIVERY_QUOTA_TIMEZONE;
    const periods = (provider: string, monthly?: { start: Date; end: Date; limit: number }) => {
      const local = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
      const get = (type: string) => local.find((p) => p.type === type)?.value ?? '00';
      const dayStart = zonedBoundary(`${get('year')}-${get('month')}-${get('day')} 00:00`, zone);
      const hourStart = zonedBoundary(`${get('year')}-${get('month')}-${get('day')} ${get('hour')}:00`, zone);
      const nextDay = nextDayBoundary(get('year'),get('month'),get('day'),zone); const nextHour = new Date(hourStart.getTime() + 3_600_000);
      if (provider === 'brevo') return [{ kind: 'day', start: dayStart, end: nextDay, limit: quota.BREVO_DAILY_LIMIT }];
      const values = [{ kind: 'day', start: dayStart, end: nextDay, limit: quota.SMTP2GO_DAILY_LIMIT }];
      if (quota.SMTP2GO_SENDER_DOMAIN_VERIFIED === 'false') values.push({ kind: 'hour', start: hourStart, end: nextHour, limit: quota.SMTP2GO_HOURLY_LIMIT ?? 25 });
      values.push(monthly ? { kind: 'month', start: monthly.start, end: monthly.end, limit: Math.min(quota.SMTP2GO_MONTHLY_LIMIT, monthly.limit) } : { kind: 'month', start: zonedBoundary(`${get('year')}-${get('month')}-01 00:00`, zone), end: nextMonthBoundary(get('year'), get('month'), zone), limit: quota.SMTP2GO_MONTHLY_LIMIT });
      return values;
    };
    const send = async (provider: EmailProvider, usage?: { used: number; limit: number; start: Date; end: Date }) => {
      const windows = periods(provider.providerName, usage);
      if (!(await this.reserveQuota(job.id, provider.providerName, windows, usage?.used))) return null;
      try {
        const result = await provider.sendEmail({ destination: job.destination, content: job.content, subject: job.subject ?? '', deliveryId: job.id });
        await this.finalizeQuota(job.id, provider.providerName, windows, 'submitted');
        await this.database.query(`UPDATE sms_deliveries SET provider=$2,provider_reference=$3,status=$4,sent_at=CASE WHEN $4 IN ('sent','delivered') THEN now() ELSE sent_at END,updated_at=now() WHERE id=$1`, [job.id, provider.providerName, result.providerReference, result.status]);
        await this.database.query('INSERT INTO sms_delivery_events(delivery_id,event_type,safe_detail) VALUES($1,$2,$3)', [job.id, result.status, `provider_${provider.providerName}`]);
        return 'sent' as const;
      } catch (error) {
        const kind = error && typeof error === 'object' && 'kind' in error ? String((error as {kind:unknown}).kind) : 'unknown';
        if (kind === 'quota_exhausted') { await this.finalizeQuota(job.id, provider.providerName, windows, 'released'); return 'quota' as const; }
        await this.finalizeQuota(job.id, provider.providerName, windows, kind === 'unknown' ? 'uncertain' : 'released');
        const code = error && typeof error === 'object' && 'safeCode' in error ? String((error as {safeCode:unknown}).safeCode) : 'provider_error';
        const status = kind === 'unknown' ? 'unknown' : kind === 'transient' && job.attemptCount < 4 ? 'queued' : 'failed';
        await this.database.query(`UPDATE sms_deliveries SET status=$2,next_attempt_at=CASE WHEN $2='queued' THEN now()+($3*interval '1 second') ELSE next_attempt_at END,updated_at=now() WHERE id=$1`, [job.id, status, 30 * (2 ** Math.min(6, job.attemptCount - 1))]);
        await this.database.query('INSERT INTO sms_delivery_events(delivery_id,event_type,safe_detail) VALUES($1,$2,$3)', [job.id, status === 'queued' ? 'retry_scheduled' : status, `${provider.providerName}_${code}`.slice(0, 500)]);
        return status === 'unknown' ? 'unknown' as const : 'stopped' as const;
      }
    };
    const primaryWindows = periods('brevo');
    const primaryReserved = await this.reserveQuota(job.id, 'brevo', primaryWindows);
    if (primaryReserved) try {
      const result = await brevo.sendEmail({ destination: job.destination, content: job.content, subject: job.subject ?? '', deliveryId: job.id });
      await this.finalizeQuota(job.id, 'brevo', primaryWindows, 'submitted');
      await this.recordEmailAccepted(job.id, 'brevo', result);
      return true;
    } catch (error) {
      const kind = error && typeof error === 'object' && 'kind' in error ? String((error as {kind:unknown}).kind) : 'unknown';
      if (!shouldFallbackEmailProvider(kind)) {
        await this.finalizeQuota(job.id, 'brevo', primaryWindows, kind === 'unknown' ? 'uncertain' : 'released');
        const status = kind === 'unknown' ? 'unknown' : kind === 'transient' && job.attemptCount < 4 ? 'queued' : 'failed';
        await this.database.query('UPDATE sms_deliveries SET status=$2,updated_at=now() WHERE id=$1', [job.id, status]);
        await this.database.query('INSERT INTO sms_delivery_events(delivery_id,event_type,safe_detail) VALUES($1,$2,$3)', [job.id, status === 'queued' ? 'retry_scheduled' : status, `brevo_${String((error as {safeCode?:string}).safeCode ?? 'provider_error')}`]);
        return true;
      }
      await this.finalizeQuota(job.id, 'brevo', primaryWindows, 'released');
      await this.database.query(`INSERT INTO sms_delivery_events(delivery_id,event_type,safe_detail) VALUES($1,'provider_fallback','brevo_quota_exhausted')`,[job.id]);
    }
    let month: {used:number;limit:number;start:Date;end:Date} | undefined;
    try { month = smtp.getMonthlyCycle ? await smtp.getMonthlyCycle() : undefined; }
    catch { await this.database.query(`UPDATE sms_deliveries SET status='queued',next_attempt_at=now()+interval '15 minutes',updated_at=now() WHERE id=$1`,[job.id]); await this.database.query(`INSERT INTO sms_delivery_events(delivery_id,event_type,safe_detail) VALUES($1,'retry_scheduled','smtp2go_quota_report_unavailable')`,[job.id]); return true; }
    const fallbackResult = await send(smtp, month);
    if (fallbackResult === 'sent' || fallbackResult === 'unknown' || fallbackResult === 'stopped') return true;
    const allWindows = periods('smtp2go', month);
    const retryAt = allWindows.reduce((min, window) => window.end < min ? window.end : min, allWindows[0].end);
    await this.markEmailQuotaExhausted(job.id, retryAt);
    return true;
  }

  private async reserveQuota(deliveryId: string, provider: string, windows: Array<{kind:string;start:Date;end:Date;limit:number}>, providerUsed = 0) {
    return this.database.transaction(async (client) => {
      for (const window of [...windows].sort((a,b) => a.kind.localeCompare(b.kind))) {
        await client.query(`INSERT INTO delivery_quota_counters(provider,period_kind,period_start,period_end,quota_limit,submitted_count) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(provider,period_kind,period_start) DO UPDATE SET period_end=EXCLUDED.period_end,quota_limit=EXCLUDED.quota_limit,submitted_count=GREATEST(delivery_quota_counters.submitted_count,EXCLUDED.submitted_count),updated_at=now()`, [provider,window.kind,window.start,window.end,window.limit,providerUsed]);
      }
      for (const window of [...windows].sort((a,b) => a.kind.localeCompare(b.kind))) {
        const counter = await client.query<{submitted:number;reserved:number;limit:number}>(`SELECT submitted_count AS submitted,reserved_count AS reserved,quota_limit AS limit FROM delivery_quota_counters WHERE provider=$1 AND period_kind=$2 AND period_start=$3 FOR UPDATE`, [provider,window.kind,window.start]);
        const row=counter.rows[0]; if (row.submitted+row.reserved>=row.limit) return false;
      }
      for (const window of windows) {
        const reservation = await client.query(`INSERT INTO delivery_quota_reservations(delivery_id,provider,period_kind,period_start,state) VALUES($1,$2,$3,$4,'reserved') ON CONFLICT(delivery_id,provider,period_kind,period_start) DO UPDATE SET state='reserved',created_at=now() WHERE delivery_quota_reservations.state='released' RETURNING id`,[deliveryId,provider,window.kind,window.start]);
        if (!reservation.rowCount) return false;
        await client.query(`UPDATE delivery_quota_counters SET reserved_count=reserved_count+1,updated_at=now() WHERE provider=$1 AND period_kind=$2 AND period_start=$3`,[provider,window.kind,window.start]);
      }
      return true;
    });
  }
  private async finalizeQuota(deliveryId:string,provider:string,windows:Array<{kind:string;start:Date}>,state:'submitted'|'released'|'uncertain') {
    await this.database.transaction(async(client)=>{ for(const window of windows){ const changed=await client.query(`UPDATE delivery_quota_reservations SET state=$5 WHERE delivery_id=$1 AND provider=$2 AND period_kind=$3 AND period_start=$4 AND state='reserved' RETURNING delivery_id`,[deliveryId,provider,window.kind,window.start,state]); if(changed.rowCount && state !== 'uncertain'){await client.query(`UPDATE delivery_quota_counters SET reserved_count=GREATEST(0,reserved_count-1),submitted_count=submitted_count+$4::int,updated_at=now() WHERE provider=$1 AND period_kind=$2 AND period_start=$3`,[provider,window.kind,window.start,state==='submitted'?1:0]);}} });
  }
  private async recordEmailAccepted(id:string,provider:string,result:SmsSendResult){await this.database.query('UPDATE sms_deliveries SET provider=$2,provider_reference=$3,status=$4,sent_at=CASE WHEN $4 IN (\'sent\',\'delivered\') THEN now() ELSE sent_at END,updated_at=now() WHERE id=$1',[id,provider,result.providerReference,result.status]);await this.database.query('INSERT INTO sms_delivery_events(delivery_id,event_type,safe_detail) VALUES($1,$2,$3)',[id,result.status,`provider_${provider}`]);}
  private async markEmailQuotaExhausted(id:string,retryAt:Date){await this.database.query(`UPDATE sms_deliveries SET status='quota_exhausted',provider='brevo',next_attempt_at=$2,updated_at=now() WHERE id=$1`,[id,retryAt]);await this.database.query(`INSERT INTO sms_delivery_events(delivery_id,event_type,safe_detail) VALUES($1,'quota_exhausted','email_provider_quotas_exhausted')`,[id]);}

  async acceptEmailStatus(provider: 'brevo' | 'smtp2go', reference: string, status: 'sent' | 'delivered' | 'failed', eventTime: string) {
    return this.database.transaction(async (client) => {
      const found = await client.query<{id:string;status:string}>(`SELECT id,status FROM sms_deliveries WHERE channel='email' AND provider=$1 AND provider_reference=$2 FOR UPDATE`,[provider,reference]);
      const delivery=found.rows[0]; if(!delivery) return {accepted:true,unmatched:true};
      const key=`${provider}:${reference}:${status}:${eventTime}`;
      const inserted=await client.query('INSERT INTO sms_delivery_events(delivery_id,event_type,provider_event_key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',[delivery.id,status,key]);
      if(!inserted.rowCount)return {accepted:true,duplicate:true};
      if(shouldAdvanceDeliveryStatus(delivery.status,status))await client.query(`UPDATE sms_deliveries SET status=$2,sent_at=CASE WHEN $2 IN ('sent','delivered') THEN COALESCE(sent_at,now()) ELSE sent_at END,delivered_at=CASE WHEN $2='delivered' THEN COALESCE(delivered_at,now()) ELSE delivered_at END,failed_at=CASE WHEN $2='failed' THEN COALESCE(failed_at,now()) ELSE failed_at END,updated_at=now() WHERE id=$1`,[delivery.id,status]);
      return {accepted:true,duplicate:false};
    });
  }

  async acceptTwilioStatus(deliveryId: string, params: Record<string, string>) {
    const sid = params.MessageSid; const raw = params.MessageStatus;
    if (!sid || !/^SM[a-fA-F0-9]{32}$/.test(sid) || !raw || !['queued','accepted','scheduled','sending','sent','delivered','failed','undelivered'].includes(raw)) throw new BadRequestException('Invalid provider status event.');
    const status = raw === 'delivered' ? 'delivered' : ['failed','undelivered'].includes(raw) ? 'failed' : raw === 'sent' ? 'sent' : 'sending';
    const eventKey = `twilio:${sid}:${raw}:${params.ErrorCode ?? ''}`;
    return this.database.transaction(async (client) => {
      const found = await client.query<{ id: string; status: string; providerReference: string | null }>('SELECT id,status,provider_reference AS "providerReference" FROM sms_deliveries WHERE id=$1 FOR UPDATE', [deliveryId]);
      const delivery = found.rows[0]; if (!delivery) throw new NotFoundException('Delivery not found.');
      if (delivery.providerReference && delivery.providerReference !== sid) throw new ForbiddenException('Provider reference did not match.');
      const inserted = await client.query('INSERT INTO sms_delivery_events(delivery_id,event_type,provider_event_key,safe_detail) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id', [deliveryId, status, eventKey, params.ErrorCode ? `provider_error_${params.ErrorCode.slice(0, 40)}` : null]);
      if (!inserted.rowCount) return { accepted: true, duplicate: true };
      if (shouldAdvanceDeliveryStatus(delivery.status, status)) {
        await client.query(`UPDATE sms_deliveries SET provider_reference=$2,status=$3,sent_at=CASE WHEN $3 IN ('sent','delivered') THEN COALESCE(sent_at,now()) ELSE sent_at END,delivered_at=CASE WHEN $3='delivered' THEN COALESCE(delivered_at,now()) ELSE delivered_at END,failed_at=CASE WHEN $3='failed' THEN COALESCE(failed_at,now()) ELSE failed_at END,updated_at=now() WHERE id=$1`, [deliveryId, sid, status]);
      }
      return { accepted: true, duplicate: false };
    });
  }

  async acceptMetaStatus(providerReference: string, rawStatus: string, occurredAt: string, errorCode?: string) {
    if (!/^wamid\./.test(providerReference) || !['sent','delivered','failed'].includes(rawStatus) || !/^\d{1,14}$/.test(occurredAt)) throw new BadRequestException('Invalid WhatsApp status event.');
    const status = rawStatus === 'delivered' ? 'delivered' : rawStatus === 'failed' ? 'failed' : 'sent';
    const eventKey = `meta:${providerReference}:${rawStatus}:${occurredAt}`;
    return this.database.transaction(async (client) => {
      const found = await client.query<{ id: string; status: string }>(`SELECT id,status FROM sms_deliveries WHERE provider='meta_whatsapp' AND provider_reference=$1 FOR UPDATE`, [providerReference]);
      const delivery = found.rows[0]; if (!delivery) return { accepted: true, unmatched: true };
      const inserted = await client.query('INSERT INTO sms_delivery_events(delivery_id,event_type,provider_event_key,safe_detail) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id', [delivery.id, status, eventKey, errorCode ? `meta_error_${errorCode.slice(0, 40)}` : null]);
      if (!inserted.rowCount) return { accepted: true, duplicate: true };
      if (shouldAdvanceDeliveryStatus(delivery.status, status)) {
        await client.query(`UPDATE sms_deliveries SET status=$2,sent_at=CASE WHEN $2 IN ('sent','delivered') THEN COALESCE(sent_at,to_timestamp($3::double precision)) ELSE sent_at END,delivered_at=CASE WHEN $2='delivered' THEN COALESCE(delivered_at,to_timestamp($3::double precision)) ELSE delivered_at END,failed_at=CASE WHEN $2='failed' THEN COALESCE(failed_at,to_timestamp($3::double precision)) ELSE failed_at END,updated_at=now() WHERE id=$1`, [delivery.id, status, Number(occurredAt)]);
      }
      return { accepted: true, duplicate: false };
    });
  }

  private async candidates(queryer: Queryer, ownerUserId: string, campaignId: string, channel: 'sms' | 'whatsapp' | 'email') {
    const result = await queryer.query<Candidate>(
        `SELECT r.contact_id AS "contactId",c.first_name AS "firstName",c.last_name AS "lastName",
         CASE WHEN $3='email' THEN c.normalized_email ELSE c.normalized_phone END AS phone,cc.state,c.archived_at IS NOT NULL AS archived,
         EXISTS(SELECT 1 FROM contact_channel_suppressions s WHERE s.contact_id=c.id AND s.channel=$3) AS suppressed,
         $3=ANY(r.assigned_channels) AS assigned FROM campaign_recipients r JOIN contacts c ON c.id=r.contact_id AND c.owner_user_id=r.owner_user_id
         LEFT JOIN contact_channel_consents cc ON cc.contact_id=c.id AND cc.channel=$3
         WHERE r.campaign_id=$1 AND r.owner_user_id=$2 ORDER BY r.contact_id`, [campaignId, ownerUserId, channel]);
    return result.rows;
  }
}
