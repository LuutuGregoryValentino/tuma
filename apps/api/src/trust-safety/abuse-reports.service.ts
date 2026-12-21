import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { isEmail } from 'class-validator';
import { normalizePhone } from '../contacts/contact-normalization';
import { DatabaseService } from '../database/database.service';
import type {
  CreateAbuseReportDto,
  FlagSenderForReviewDto,
  UpdateAbuseReportDto,
  UpdateSenderReviewFlagDto,
} from './abuse-reports.dto';

function normalizedReportingIdentity(dto: CreateAbuseReportDto) {
  const identity = dto.reportingIdentity?.trim();
  if (!identity) return null;
  if (dto.channel === 'email') {
    if (!isEmail(identity)) throw new BadRequestException('Enter a valid email address for this channel.');
    return { column: 'normalized_email', value: identity.toLowerCase() } as const;
  }
  const phone = normalizePhone(identity);
  if (!phone.normalizedPhone) throw new BadRequestException('Enter a valid phone number for this channel.');
  return { column: 'normalized_phone', value: phone.normalizedPhone } as const;
}

@Injectable()
export class AbuseReportsService {
  constructor(private readonly database: DatabaseService) {}

  async create(dto: CreateAbuseReportDto) {
    const identity = normalizedReportingIdentity(dto);
    return this.database.transaction(async (client) => {
      const campaignResult = await client.query<{ senderUserId: string; channels: string[] }>(
        `SELECT owner_user_id AS "senderUserId", channels
         FROM campaigns WHERE id=$1`, [dto.campaignId],
      );
      const campaign = campaignResult.rows[0];
      if (!campaign || !campaign.channels.includes(dto.channel)) {
        throw new NotFoundException('Campaign not found.');
      }

      let recipientContactIds: string[] = [];
      if (identity) {
        const recipients = await client.query<{ id: string }>(
          `SELECT DISTINCT c.id
           FROM campaign_recipients r
           JOIN contacts c ON c.id=r.contact_id AND c.owner_user_id=r.owner_user_id
           WHERE r.campaign_id=$1 AND r.owner_user_id=$2 AND $3=ANY(r.assigned_channels)
             AND c.${identity.column}=$4
           ORDER BY c.id`,
          [dto.campaignId, campaign.senderUserId, dto.channel, identity.value],
        );
        recipientContactIds = recipients.rows.map(({ id }) => id);
      }

      const reporterContactId = recipientContactIds[0] ?? null;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO abuse_reports
           (campaign_id, sender_user_id, channel, category, description, reporter_contact_id)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (campaign_id, reporter_contact_id)
           WHERE reporter_contact_id IS NOT NULL DO NOTHING
         RETURNING id`,
        [dto.campaignId, campaign.senderUserId, dto.channel, dto.category, dto.description ?? null, reporterContactId],
      );

      let reportId = inserted.rows[0]?.id;
      if (!reportId && reporterContactId) {
        const existing = await client.query<{ id: string }>(
          'SELECT id FROM abuse_reports WHERE campaign_id=$1 AND reporter_contact_id=$2',
          [dto.campaignId, reporterContactId],
        );
        reportId = existing.rows[0]?.id;
      }
      if (!reportId) throw new Error('The abuse report could not be persisted.');

      if (dto.requestSuppression && recipientContactIds.length) {
        await client.query(
          `INSERT INTO contact_channel_suppressions (contact_id, channel, source, abuse_report_id)
           SELECT contact_id, $2, 'recipient_request', $3
           FROM unnest($1::uuid[]) AS contact_id
           ON CONFLICT (contact_id, channel) DO NOTHING`,
          [recipientContactIds, dto.channel, reportId],
        );
      }

      return { submitted: true, suppressionRequested: dto.requestSuppression === true };
    });
  }

  async adminList(limit = 50) {
    const result = await this.database.query(
      `SELECT report.id, report.campaign_id AS "campaignId", report.sender_user_id AS "senderUserId",
         sender.email AS "senderEmail", campaign.name AS "campaignName", report.channel, report.category,
         report.description, (report.reporter_contact_id IS NOT NULL) AS "reporterIdentityAvailable",
         report.status, report.decision, report.investigation_notes AS "investigationNotes",
         report.created_at AS "reportedAt", report.updated_at AS "updatedAt",
         reviewer.email AS "reviewedByEmail", report.reviewed_at AS "reviewedAt"
       FROM abuse_reports report
       JOIN users sender ON sender.id=report.sender_user_id
       JOIN campaigns campaign ON campaign.id=report.campaign_id
       LEFT JOIN users reviewer ON reviewer.id=report.reviewed_by_user_id
       ORDER BY report.created_at DESC, report.id DESC LIMIT $1`, [limit],
    );
    return { data: result.rows };
  }

  async adminUpdate(reportId: string, adminUserId: string, dto: UpdateAbuseReportDto) {
    if (dto.status === 'resolved' && !dto.decision) {
      throw new BadRequestException('Choose an investigation decision before resolving a report.');
    }
    return this.database.transaction(async (client) => {
      const current = await client.query<{ senderUserId: string; status: string; decision: string | null }>(
        `SELECT sender_user_id AS "senderUserId", status, decision
         FROM abuse_reports WHERE id=$1 FOR UPDATE`, [reportId],
      );
      const report = current.rows[0];
      if (!report) throw new NotFoundException('Abuse report not found.');
      const nextDecision = dto.decision ?? report.decision;
      const wasConfirmed = report.status === 'resolved' && report.decision === 'confirmed';
      const willBeConfirmed = dto.status === 'resolved' && nextDecision === 'confirmed';
      const result = await client.query(
        `UPDATE abuse_reports
         SET status=$2, decision=COALESCE($3, decision),
             investigation_notes=COALESCE($4, investigation_notes),
             reviewed_by_user_id=$5, reviewed_at=now(), updated_at=now()
         WHERE id=$1
         RETURNING id, status, decision, investigation_notes AS "investigationNotes",
           reviewed_by_user_id AS "reviewedByUserId", reviewed_at AS "reviewedAt", updated_at AS "updatedAt"`,
        [reportId, dto.status, dto.decision ?? null, dto.investigationNotes ?? null, adminUserId],
      );
      if (wasConfirmed !== willBeConfirmed) {
        await client.query('UPDATE campaigns SET risk_held=true WHERE owner_user_id=$1', [report.senderUserId]);
      }
      return result.rows[0];
    });
  }

  async flagSenderForReview(senderUserId: string, adminUserId: string, dto: FlagSenderForReviewDto) {
    return this.database.transaction(async (client) => {
      const sender = await client.query('SELECT 1 FROM users WHERE id=$1', [senderUserId]);
      if (!sender.rowCount) throw new NotFoundException('Sender not found.');
      if (dto.reportId) {
        const report = await client.query(
          'SELECT 1 FROM abuse_reports WHERE id=$1 AND sender_user_id=$2',
          [dto.reportId, senderUserId],
        );
        if (!report.rowCount) throw new NotFoundException('Abuse report not found for this sender.');
      }
      const result = await client.query<{ id: string; status: string }>(
        `INSERT INTO trust_safety_sender_review_flags
           (sender_user_id, report_id, created_by_user_id, reason)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (sender_user_id, report_id) WHERE report_id IS NOT NULL
         DO UPDATE SET status='pending', reason=EXCLUDED.reason,
           created_by_user_id=EXCLUDED.created_by_user_id, created_at=now(), cleared_at=NULL,
           cleared_by_user_id=NULL
         RETURNING id, status`,
        [senderUserId, dto.reportId ?? null, adminUserId, dto.reason],
      );
      await client.query('UPDATE campaigns SET risk_held=true WHERE owner_user_id=$1', [senderUserId]);
      return result.rows[0];
    });
  }

  async updateReviewFlag(flagId: string, adminUserId: string, dto: UpdateSenderReviewFlagDto) {
    return this.database.transaction(async (client) => {
      const current = await client.query<{ senderUserId: string; status: string }>(
        `SELECT sender_user_id AS "senderUserId", status
         FROM trust_safety_sender_review_flags WHERE id=$1 FOR UPDATE`, [flagId],
      );
      const flag = current.rows[0];
      if (!flag) throw new NotFoundException('Sender review flag not found.');
      const result = await client.query(
        `UPDATE trust_safety_sender_review_flags
         SET status=$2, cleared_at=CASE WHEN $2='cleared' THEN now() ELSE NULL END,
             cleared_by_user_id=CASE WHEN $2='cleared' THEN $3 ELSE NULL END
         WHERE id=$1
         RETURNING id, sender_user_id AS "senderUserId", report_id AS "reportId", reason, status,
           created_at AS "createdAt", cleared_at AS "clearedAt"`,
        [flagId, dto.status, adminUserId],
      );
      if (flag.status !== dto.status) {
        await client.query('UPDATE campaigns SET risk_held=true WHERE owner_user_id=$1', [flag.senderUserId]);
      }
      return result.rows[0];
    });
  }
}
