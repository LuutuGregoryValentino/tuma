import { BadRequestException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

type ReportRange = { from: string; to: string; start: Date; endExclusive: Date };
type QueryResult<T> = { rows: T[] };
type CampaignReportRow = { id: string; name: string; status: string; channels: string[]; createdAt: Date; dispatchedAt: Date | null; recipientsTargeted: number; excludedRecipients: number; queued: number; sent: number; delivered: number; failed: number; unknown: number; providers: string[] };

export function normalizeReportRange(from?: string, to?: string, now = new Date()): ReportRange {
  const end = to ? new Date(`${to.slice(0, 10)}T00:00:00.000Z`) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = from ? new Date(`${from.slice(0, 10)}T00:00:00.000Z`) : new Date(end.getTime() - 29 * 86400000);
  const invalidFrom = Boolean(from && Number.isFinite(start.getTime()) && start.toISOString().slice(0, 10) !== from.slice(0, 10));
  const invalidTo = Boolean(to && Number.isFinite(end.getTime()) && end.toISOString().slice(0, 10) !== to.slice(0, 10));
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || invalidFrom || invalidTo) throw new BadRequestException('Choose valid report dates.');
  if (start > end) throw new BadRequestException('The report start date must not be after its end date.');
  if (end.getTime() - start.getTime() > 365 * 86400000) throw new BadRequestException('Custom report ranges may cover at most 366 calendar days.');
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10), start, endExclusive: new Date(end.getTime() + 86400000) };
}

export function csvCell(value: unknown) {
  let text = value == null ? '' : value instanceof Date ? value.toISOString() : String(value);
  if (/^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

const dateSql = `c.created_at >= $2 AND c.created_at < $3`;
const deliveryStatusCounts = `
  count(*) FILTER (WHERE d.status IN ('queued','quota_exhausted'))::int AS queued,
  count(*) FILTER (WHERE d.status IN ('sending','sent'))::int AS sent,
  count(*) FILTER (WHERE d.status='delivered')::int AS delivered,
  count(*) FILTER (WHERE d.status='failed')::int AS failed,
  count(*) FILTER (WHERE d.status='unknown')::int AS unknown`;

@Injectable()
export class ReportsService {
  constructor(private readonly database: DatabaseService) {}

  async overview(ownerUserId: string, from?: string, to?: string) {
    const range = normalizeReportRange(from, to);
    const values = [ownerUserId, range.start, range.endExclusive];
    const [campaignTotals, deliveryTotals, channels, providers, activity, campaigns, fallback] = await Promise.all([
      this.database.query<{ campaigns: number; recipients: number; excluded: number }>(
        `WITH scoped AS (
           SELECT c.id FROM campaigns c WHERE c.owner_user_id=$1 AND (
             ${dateSql} OR EXISTS (SELECT 1 FROM sms_deliveries d WHERE d.campaign_id=c.id AND d.owner_user_id=c.owner_user_id AND d.queued_at >= $2 AND d.queued_at < $3))
         )
         SELECT count(DISTINCT s.id)::int AS campaigns,
           coalesce(sum((SELECT count(*) FROM campaign_recipients r WHERE r.campaign_id=s.id AND r.owner_user_id=$1 AND cardinality(r.assigned_channels)>0)),0)::int AS recipients,
           coalesce(sum((SELECT count(*) FROM campaign_recipients r WHERE r.campaign_id=s.id AND r.owner_user_id=$1 AND (cardinality(r.assigned_channels)=0 OR r.channel_reasons <> '{}'::jsonb))),0)::int AS excluded
         FROM scoped s`, values),
      this.database.query<{ queued: number; sent: number; delivered: number; failed: number; unknown: number }>(
        `SELECT ${deliveryStatusCounts} FROM sms_deliveries d WHERE d.owner_user_id=$1 AND d.queued_at >= $2 AND d.queued_at < $3`, values),
      this.database.query<{ channel: string; queued: number; sent: number; delivered: number; failed: number; unknown: number }>(
        `SELECT d.channel, ${deliveryStatusCounts} FROM sms_deliveries d
         WHERE d.owner_user_id=$1 AND d.queued_at >= $2 AND d.queued_at < $3 GROUP BY d.channel ORDER BY d.channel`, values),
      this.database.query<{ provider: string; channel: string; submitted: number; delivered: number; failed: number; unknown: number }>(
        `SELECT d.provider,d.channel,count(*) FILTER (WHERE d.provider_reference IS NOT NULL)::int AS submitted,
          count(*) FILTER (WHERE d.status='delivered')::int AS delivered,count(*) FILTER (WHERE d.status='failed')::int AS failed,
          count(*) FILTER (WHERE d.status='unknown')::int AS unknown
         FROM sms_deliveries d WHERE d.owner_user_id=$1 AND d.queued_at >= $2 AND d.queued_at < $3 GROUP BY d.provider,d.channel ORDER BY d.channel,d.provider`, values),
      this.database.query<{ date: string; queued: number; delivered: number; failed: number }>(
        `SELECT d.queued_at::date::text AS date,count(*)::int AS queued,count(*) FILTER (WHERE d.status='delivered')::int AS delivered,
          count(*) FILTER (WHERE d.status='failed')::int AS failed FROM sms_deliveries d
         WHERE d.owner_user_id=$1 AND d.queued_at >= $2 AND d.queued_at < $3 GROUP BY d.queued_at::date ORDER BY d.queued_at::date`, values),
      this.campaignRows(ownerUserId, range),
      this.database.query<{ count: number }>(
        `SELECT count(DISTINCT e.delivery_id)::int AS count FROM sms_delivery_events e JOIN sms_deliveries d ON d.id=e.delivery_id
         WHERE d.owner_user_id=$1 AND d.channel='email' AND e.event_type='provider_fallback' AND d.queued_at >= $2 AND d.queued_at < $3`, values),
    ]);
    const totals = deliveryTotals.rows[0] ?? { queued: 0, sent: 0, delivered: 0, failed: 0, unknown: 0 };
    const resolved = totals.sent + totals.delivered + totals.failed + totals.unknown;
    return {
      range: { from: range.from, to: range.to },
      totals: { campaigns: campaignTotals.rows[0]?.campaigns ?? 0, recipientsTargeted: campaignTotals.rows[0]?.recipients ?? 0,
        excludedRecipients: campaignTotals.rows[0]?.excluded ?? 0, ...totals, deliverySuccessRate: resolved ? totals.delivered / resolved : 0 },
      channels: channels.rows,
      providers: providers.rows,
      emailFallbacks: fallback.rows[0]?.count ?? 0,
      activity: activity.rows,
      campaigns: campaigns.rows,
    };
  }

  async exportCsv(ownerUserId: string, from?: string, to?: string) {
    const range = normalizeReportRange(from, to);
    const rows = await this.campaignRows(ownerUserId, range);
    const headings = ['campaign_id','campaign','status','channels','created_at','last_dispatch_at','recipients_targeted','excluded_recipients','queued','submitted','delivered','failed','unknown','providers'];
    const lines = [headings.map(csvCell).join(',')];
    for (const row of rows.rows) lines.push([
      row.id,row.name,row.status,(row.channels as string[]).join('|'),row.createdAt,row.dispatchedAt,row.recipientsTargeted,row.excludedRecipients,
      row.queued,row.sent,row.delivered,row.failed,row.unknown,(row.providers as string[]).join('|'),
    ].map(csvCell).join(','));
    return { fileName: `tuma-reports-${range.from}-${range.to}.csv`, content: lines.join('\r\n') + '\r\n' };
  }

  private async campaignRows(ownerUserId: string, range: ReportRange): Promise<QueryResult<CampaignReportRow>> {
    return this.database.query(`WITH scoped AS (
        SELECT c.id,c.name,c.status,c.channels,c.created_at FROM campaigns c WHERE c.owner_user_id=$1 AND (
          c.created_at >= $2 AND c.created_at < $3 OR EXISTS(SELECT 1 FROM sms_deliveries dx WHERE dx.campaign_id=c.id AND dx.owner_user_id=c.owner_user_id AND dx.queued_at >= $2 AND dx.queued_at < $3))
      ), recipient_stats AS (
        SELECT r.campaign_id,count(*) FILTER(WHERE cardinality(r.assigned_channels)>0)::int AS targeted,
          count(*) FILTER(WHERE cardinality(r.assigned_channels)=0 OR r.channel_reasons <> '{}'::jsonb)::int AS excluded
        FROM campaign_recipients r JOIN scoped s ON s.id=r.campaign_id WHERE r.owner_user_id=$1 GROUP BY r.campaign_id
      ), delivery_stats AS (
        SELECT d.campaign_id,max(d.queued_at) AS dispatched_at,${deliveryStatusCounts},
          coalesce(array_agg(DISTINCT d.provider) FILTER(WHERE d.provider_reference IS NOT NULL),ARRAY[]::text[]) AS providers
        FROM scoped s LEFT JOIN sms_deliveries d ON d.campaign_id=s.id AND d.owner_user_id=$1 AND d.queued_at >= $2 AND d.queued_at < $3 GROUP BY d.campaign_id
      )
      SELECT s.id,s.name,s.status,s.channels,s.created_at AS "createdAt",ds.dispatched_at AS "dispatchedAt",
        coalesce(rs.targeted,0)::int AS "recipientsTargeted",coalesce(rs.excluded,0)::int AS "excludedRecipients",
        coalesce(ds.queued,0)::int AS queued,coalesce(ds.sent,0)::int AS sent,coalesce(ds.delivered,0)::int AS delivered,
        coalesce(ds.failed,0)::int AS failed,coalesce(ds.unknown,0)::int AS unknown,ds.providers
      FROM scoped s LEFT JOIN recipient_stats rs ON rs.campaign_id=s.id LEFT JOIN delivery_stats ds ON ds.campaign_id=s.id
      ORDER BY s.created_at DESC,s.id`, [ownerUserId, range.start, range.endExclusive]);
  }
}
