import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { QueryResultRow } from 'pg';
import { DatabaseService } from '../database/database.service';
import type { CampaignAccountabilityDto, CampaignDeclarationConfirmationDto } from '../campaigns/campaign.dto';
import { assessCampaignRisk, type RiskAssessmentResult } from './risk-assessment.engine';

type Queryer = { query<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }> };

type AssessmentRow = RiskAssessmentResult & {
  id: string;
  campaignId: string;
  ownerUserId: string;
  campaignUpdatedAt: Date;
  assessedAt: Date;
};

export const SENDER_DECLARATION_VERSION = 'tuma-sender-accountability-v1';

function validateAccountability(value: CampaignAccountabilityDto | Record<string, unknown> | null | undefined) {
  const declaration = (value ?? {}) as Record<string, unknown>;
  const missing = ['purpose', 'recipientRelationship', 'contactSource', 'lawfulBasisType', 'lawfulBasisExplanation']
    .filter((key) => typeof declaration[key] !== 'string' || !(declaration[key] as string).trim());
  if (typeof declaration.evidenceRetained !== 'boolean') missing.push('evidenceRetained');
  if ((declaration.contactSource === 'other' || declaration.lawfulBasisType === 'other' || declaration.unusualBasis === true)
    && (typeof declaration.unusualSourceExplanation !== 'string' || !declaration.unusualSourceExplanation.trim())) {
    missing.push('unusualSourceExplanation');
  }
  if (missing.length) throw new BadRequestException(`Complete the campaign accountability fields before review: ${missing.join(', ')}.`);
  return declaration;
}

function countLinkReferences(messages: Array<{ content: string }>) {
  const urlReference = /(?:https?:\/\/|www\.)[^\s<>"']+/gi;
  return messages.reduce((count, message) => count + (message.content.match(urlReference)?.length ?? 0), 0);
}

async function assignedRecipientsMeetCurrentEligibility(queryer: Queryer, campaignId: string, ownerUserId: string) {
  const result = await queryer.query<{ invalid: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM campaign_recipients r
       JOIN contacts c ON c.id=r.contact_id AND c.owner_user_id=r.owner_user_id
       CROSS JOIN LATERAL unnest(r.assigned_channels) AS assigned(channel)
       LEFT JOIN contact_channel_consents consent ON consent.contact_id=c.id AND consent.channel=assigned.channel
       WHERE r.campaign_id=$1 AND r.owner_user_id=$2
         AND (c.archived_at IS NOT NULL
           OR consent.state IS DISTINCT FROM 'opted_in'
           OR EXISTS (SELECT 1 FROM contact_channel_suppressions suppression
                      WHERE suppression.contact_id=c.id AND suppression.channel=assigned.channel)
           OR (assigned.channel IN ('sms','whatsapp') AND c.normalized_phone IS NULL)
           OR (assigned.channel='email' AND c.normalized_email IS NULL))
     ) AS invalid`, [campaignId, ownerUserId],
  );
  return result.rows[0]?.invalid !== true;
}

@Injectable()
export class TrustSafetyService {
  constructor(private readonly database: DatabaseService) {}

  async assessCampaign(ownerUserId: string, campaignId: string) {
    return this.database.transaction(async (client) => {
      const campaignResult = await client.query<{
        id: string; ownerUserId: string; campaignUpdatedAt: Date; createdAt: Date; accountStatus: string; channels: Array<'sms' | 'whatsapp' | 'email'>;
        emailVerified: boolean | null; phoneVerified: boolean | null;
        businessIdentityApplicable: boolean | null; businessIdentityVerified: boolean | null;
        previousCampaignCount: number; audienceSize: number; accountability: CampaignAccountabilityDto;
        declarationId: string | null; consentEvidenceConsistent: boolean;
        confirmedAbuseFindingCount: number; senderReviewFlagCount: number;
      }>(
        `SELECT c.id, c.owner_user_id AS "ownerUserId", c.updated_at AS "campaignUpdatedAt", c.channels,
           u.created_at AS "createdAt", u.account_status AS "accountStatus",
           u.email_verified AS "emailVerified", u.phone_verified AS "phoneVerified",
           u.business_identity_applicable AS "businessIdentityApplicable",
           u.business_identity_verified AS "businessIdentityVerified",
           c.accountability_declaration AS accountability,
           (SELECT d.id FROM campaign_sender_declarations d WHERE d.campaign_id=c.id AND d.owner_user_id=c.owner_user_id AND d.campaign_updated_at=c.updated_at ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1) AS "declarationId",
           NOT EXISTS (
             SELECT 1 FROM campaign_recipients r
             CROSS JOIN LATERAL unnest(r.assigned_channels) AS assigned(channel)
             LEFT JOIN contact_channel_consents cc ON cc.contact_id=r.contact_id AND cc.channel=assigned.channel
             LEFT JOIN LATERAL (
               SELECT e.event_type, e.source FROM contact_consent_events e
               WHERE e.contact_id=r.contact_id AND e.channel=assigned.channel
               ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1
             ) latest_event ON true
             WHERE r.campaign_id=c.id AND r.owner_user_id=c.owner_user_id
               AND (cc.state IS DISTINCT FROM 'opted_in' OR cc.source IS NULL OR latest_event.event_type IS DISTINCT FROM 'granted' OR latest_event.source IS DISTINCT FROM cc.source)
           ) AS "consentEvidenceConsistent",
           (SELECT count(*)::int FROM campaigns previous WHERE previous.owner_user_id=c.owner_user_id AND previous.id<>c.id) AS "previousCampaignCount",
           (SELECT count(*)::int FROM abuse_reports report
             WHERE report.sender_user_id=c.owner_user_id AND report.status='resolved' AND report.decision='confirmed') AS "confirmedAbuseFindingCount",
           (SELECT count(*)::int FROM trust_safety_sender_review_flags review_flag
             WHERE review_flag.sender_user_id=c.owner_user_id AND review_flag.status='pending') AS "senderReviewFlagCount",
           (SELECT count(*)::int FROM campaign_recipients r WHERE r.campaign_id=c.id AND r.owner_user_id=c.owner_user_id AND cardinality(r.assigned_channels)>0) AS "audienceSize"
         FROM campaigns c JOIN users u ON u.id=c.owner_user_id
         WHERE c.id=$1 AND c.owner_user_id=$2 FOR UPDATE OF c`, [campaignId, ownerUserId],
      );
      const campaign = campaignResult.rows[0];
      if (!campaign) throw new NotFoundException('Campaign not found.');

      const messageResult = await client.query<{ content: string }>(
        'SELECT content FROM campaign_messages WHERE campaign_id=$1 AND owner_user_id=$2 ORDER BY channel',
        [campaignId, ownerUserId],
      );
      const consentAllowed = await assignedRecipientsMeetCurrentEligibility(client, campaignId, ownerUserId);
      const assessedAt = new Date();
      const result = assessCampaignRisk({
        assessedAt,
        sender: {
          createdAt: campaign.createdAt,
          accountStatus: campaign.accountStatus,
          emailVerified: campaign.emailVerified,
          phoneVerified: campaign.phoneVerified,
          businessIdentityApplicable: campaign.businessIdentityApplicable,
          businessIdentityVerified: campaign.businessIdentityVerified,
        },
        audienceSize: campaign.audienceSize,
        channels: campaign.channels,
        previousCampaignCount: campaign.previousCampaignCount,
        confirmedAbuseFindingCount: campaign.confirmedAbuseFindingCount,
        senderReviewFlagCount: campaign.senderReviewFlagCount,
        // No sent-volume, complaint, or opt-out-spike history exists yet; those rules are skipped.
        payloadMetadata: { linkCount: countLinkReferences(messageResult.rows), attachmentCount: 0 },
        assignedRecipientsMeetConsent: consentAllowed,
        senderDeclarationConfirmed: Boolean(campaign.declarationId),
        accountability: { ...campaign.accountability, consentEvidenceConsistent: campaign.consentEvidenceConsistent },
      });

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO campaign_risk_assessments
           (campaign_id, owner_user_id, campaign_updated_at, risk_score, risk_level, recommended_action,
            flags, rule_set_version, assessed_at, assessment_status, is_held, sender_declaration_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [campaignId, ownerUserId, campaign.campaignUpdatedAt, result.riskScore, result.riskLevel,
          result.recommendedAction, JSON.stringify(result.flags), result.ruleSetVersion, assessedAt,
          result.assessmentStatus, result.isHeld, campaign.declarationId],
      );
      await client.query('UPDATE campaigns SET risk_held=$3 WHERE id=$1 AND owner_user_id=$2', [campaignId, ownerUserId, result.isHeld]);

      return {
        id: inserted.rows[0].id,
        campaignId,
        ownerUserId,
        campaignUpdatedAt: campaign.campaignUpdatedAt,
        assessedAt,
        ...result,
        isCurrent: true,
      };
    });
  }

  async recordSenderDeclaration(ownerUserId: string, campaignId: string, confirmations: CampaignDeclarationConfirmationDto, recordedIp: string | null) {
    return this.database.transaction(async (client) => {
      const result = await client.query<{ updatedAt: Date; accountability: CampaignAccountabilityDto }>(
        `SELECT updated_at AS "updatedAt", accountability_declaration AS accountability FROM campaigns
         WHERE id=$1 AND owner_user_id=$2 FOR UPDATE`, [campaignId, ownerUserId],
      );
      const campaign = result.rows[0];
      if (!campaign) throw new NotFoundException('Campaign not found.');
      const accountability = validateAccountability(campaign.accountability);
      if (!confirmations.lawfulBasisConfirmed || !confirmations.supportingRecordsConfirmed
        || !confirmations.withdrawalsRespectedConfirmed || !confirmations.informationAccurateConfirmed) {
        throw new BadRequestException('All sender accountability confirmations are required before campaign review.');
      }
      const declaration = {
        ...accountability,
        confirmations: {
          lawfulBasisConfirmed: true,
          supportingRecordsConfirmed: true,
          withdrawalsRespectedConfirmed: true,
          informationAccurateConfirmed: true,
        },
      };
      const inserted = await client.query<{ id: string; recordedAt: Date }>(
        `INSERT INTO campaign_sender_declarations
           (campaign_id, owner_user_id, sender_user_id, campaign_updated_at, declaration_version, declaration, recorded_ip)
         SELECT c.id, c.owner_user_id, $2, c.updated_at, $3, $4, $5 FROM campaigns c
         WHERE c.id=$1 AND c.owner_user_id=$2 RETURNING id, recorded_at AS "recordedAt"`,
        [campaignId, ownerUserId, SENDER_DECLARATION_VERSION, JSON.stringify(declaration), recordedIp],
      );
      return { id: inserted.rows[0].id, campaignId, senderUserId: ownerUserId, declarationVersion: SENDER_DECLARATION_VERSION, declaration, recordedAt: inserted.rows[0].recordedAt, recordedIp };
    });
  }

  async latest(ownerUserId: string, campaignId: string) {
    const campaign = await this.ownedCampaign(ownerUserId, campaignId);
    const result = await this.database.query<AssessmentRow>(
      `SELECT id, campaign_id AS "campaignId", owner_user_id AS "ownerUserId",
         campaign_updated_at AS "campaignUpdatedAt", risk_score AS "riskScore", risk_level AS "riskLevel",
         recommended_action AS "recommendedAction", flags, rule_set_version AS "ruleSetVersion",
         assessed_at AS "assessedAt", assessment_status AS "assessmentStatus", is_held AS "isHeld"
       FROM campaign_risk_assessments WHERE campaign_id=$1 AND owner_user_id=$2
       ORDER BY assessed_at DESC, id DESC LIMIT 1`, [campaignId, ownerUserId],
    );
    const assessment = result.rows[0] ?? null;
    return {
      assessment: assessment ? { ...assessment, isCurrent: assessment.campaignUpdatedAt.getTime() === campaign.updatedAt.getTime() } : null,
      campaignHeld: campaign.riskHeld || !assessment || assessment.campaignUpdatedAt.getTime() !== campaign.updatedAt.getTime(),
    };
  }

  async history(ownerUserId: string, campaignId: string) {
    await this.ownedCampaign(ownerUserId, campaignId);
    const result = await this.database.query<AssessmentRow>(
      `SELECT id, campaign_id AS "campaignId", owner_user_id AS "ownerUserId",
         campaign_updated_at AS "campaignUpdatedAt", risk_score AS "riskScore", risk_level AS "riskLevel",
         recommended_action AS "recommendedAction", flags, rule_set_version AS "ruleSetVersion",
         assessed_at AS "assessedAt", assessment_status AS "assessmentStatus", is_held AS "isHeld"
       FROM campaign_risk_assessments WHERE campaign_id=$1 AND owner_user_id=$2
       ORDER BY assessed_at DESC, id DESC LIMIT 100`, [campaignId, ownerUserId],
    );
    return { data: result.rows.map((assessment) => ({ ...assessment })) };
  }

  async adminList(limit = 50) {
    const result = await this.database.query(
      `SELECT c.id AS "campaignId", c.owner_user_id AS "ownerUserId", u.email AS "senderEmail",
         c.name, c.channels, c.risk_held AS "riskHeld", c.accountability_declaration AS accountability,
         declaration.id AS "declarationId", declaration.declaration_version AS "declarationVersion",
         declaration.declaration AS "senderDeclaration", declaration.recorded_at AS "declarationRecordedAt",
         assessment.id AS "assessmentId", assessment.risk_score AS "riskScore", assessment.risk_level AS "riskLevel",
         assessment.recommended_action AS "recommendedAction", assessment.flags, assessment.assessed_at AS "assessedAt",
         assessment.campaign_updated_at=c.updated_at AS "assessmentCurrent"
       FROM campaigns c JOIN users u ON u.id=c.owner_user_id
       LEFT JOIN LATERAL (SELECT d.* FROM campaign_sender_declarations d WHERE d.campaign_id=c.id AND d.owner_user_id=c.owner_user_id AND d.campaign_updated_at=c.updated_at ORDER BY d.recorded_at DESC, d.id DESC LIMIT 1) declaration ON true
       LEFT JOIN LATERAL (SELECT a.* FROM campaign_risk_assessments a WHERE a.campaign_id=c.id AND a.owner_user_id=c.owner_user_id ORDER BY a.assessed_at DESC, a.id DESC LIMIT 1) assessment ON true
       ORDER BY COALESCE(assessment.assessed_at, c.updated_at) DESC, c.id DESC LIMIT $1`, [limit],
    );
    return { data: result.rows };
  }

  async adminDetails(campaignId: string) {
    const campaign = await this.database.query(
      `SELECT c.id AS "campaignId", c.owner_user_id AS "ownerUserId", u.email AS "senderEmail",
         c.name, c.channels, c.risk_held AS "riskHeld", c.accountability_declaration AS accountability,
         c.created_at AS "createdAt", c.updated_at AS "updatedAt"
       FROM campaigns c JOIN users u ON u.id=c.owner_user_id WHERE c.id=$1`, [campaignId],
    );
    if (!campaign.rows[0]) throw new NotFoundException('Campaign not found.');
    const [declarations, assessments, consentEvidence] = await Promise.all([
      this.database.query(
        `SELECT id, sender_user_id AS "senderUserId", campaign_updated_at AS "campaignUpdatedAt", declaration_version AS "declarationVersion", declaration,
           recorded_at AS "recordedAt", recorded_ip AS "recordedIp"
         FROM campaign_sender_declarations WHERE campaign_id=$1 ORDER BY recorded_at DESC, id DESC LIMIT 100`, [campaignId],
      ),
      this.database.query(
        `SELECT id, risk_score AS "riskScore", risk_level AS "riskLevel", recommended_action AS "recommendedAction",
           flags, rule_set_version AS "ruleSetVersion", assessed_at AS "assessedAt", is_held AS "isHeld"
         FROM campaign_risk_assessments WHERE campaign_id=$1 ORDER BY assessed_at DESC, id DESC LIMIT 100`, [campaignId],
      ),
      this.database.query(
        `SELECT r.contact_id AS "contactId", assigned.channel,
           cc.state, cc.source, cc.date_obtained AS "dateObtained", cc.purpose, cc.evidence,
           event.event_type AS "latestEventType", event.source AS "latestEventSource",
           event.evidence AS "latestEventEvidence", event.date_obtained AS "latestEventDateObtained",
           event.recorded_by_user_id AS "recordedByUserId", event.recorded_at AS "recordedAt"
         FROM campaign_recipients r
         CROSS JOIN LATERAL unnest(r.assigned_channels) AS assigned(channel)
         LEFT JOIN contact_channel_consents cc ON cc.contact_id=r.contact_id AND cc.channel=assigned.channel
         LEFT JOIN LATERAL (
           SELECT e.event_type, e.source, e.evidence, e.date_obtained, e.recorded_by_user_id, e.recorded_at
           FROM contact_consent_events e WHERE e.contact_id=r.contact_id AND e.channel=assigned.channel
           ORDER BY e.occurred_at DESC, e.id DESC LIMIT 1
         ) event ON true
         WHERE r.campaign_id=$1 ORDER BY assigned.channel, r.contact_id`, [campaignId],
      ),
    ]);
    return { campaign: campaign.rows[0], declarations: declarations.rows, assessments: assessments.rows, consentEvidence: consentEvidence.rows };
  }

  /** A dispatch worker must call this policy gate before any delivery attempt. */
  async evaluateDispatchAuthorization(ownerUserId: string, campaignId: string) {
    const campaign = await this.ownedCampaign(ownerUserId, campaignId);
    if (campaign.accountStatus === 'suspended') return { authorized: false, reason: 'sender_account_suspended' } as const;
    if (campaign.riskHeld) return { authorized: false, reason: 'campaign_is_held_or_unassessed' } as const;
    const latest = await this.latest(ownerUserId, campaignId);
    if (!latest.assessment || !latest.assessment.isCurrent) return { authorized: false, reason: 'current_assessment_required' } as const;
    if (latest.assessment.recommendedAction !== 'allow' || latest.assessment.isHeld) return { authorized: false, reason: 'risk_action_does_not_allow_dispatch' } as const;
    if (!(await assignedRecipientsMeetCurrentEligibility(this.database, campaignId, ownerUserId))) {
      return { authorized: false, reason: 'recipient_consent_or_eligibility_changed' } as const;
    }
    return { authorized: true, reason: 'trust_safety_checks_passed', assessmentId: latest.assessment.id } as const;
  }

  private async ownedCampaign(ownerUserId: string, campaignId: string) {
    const result = await this.database.query<{ updatedAt: Date; riskHeld: boolean; accountStatus: string }>(
      `SELECT c.updated_at AS "updatedAt", c.risk_held AS "riskHeld", u.account_status AS "accountStatus"
       FROM campaigns c JOIN users u ON u.id=c.owner_user_id
       WHERE c.id=$1 AND c.owner_user_id=$2`, [campaignId, ownerUserId],
    );
    const campaign = result.rows[0];
    if (!campaign) throw new NotFoundException('Campaign not found.');
    return campaign;
  }
}
