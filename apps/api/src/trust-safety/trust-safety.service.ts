import { Injectable, NotFoundException } from '@nestjs/common';
import type { QueryResultRow } from 'pg';
import { DatabaseService } from '../database/database.service';
import { assessCampaignRisk, type RiskAssessmentResult } from './risk-assessment.engine';

type Queryer = { query<T extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }> };

type AssessmentRow = RiskAssessmentResult & {
  id: string;
  campaignId: string;
  ownerUserId: string;
  campaignUpdatedAt: Date;
  assessedAt: Date;
};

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
        previousCampaignCount: number; audienceSize: number;
      }>(
        `SELECT c.id, c.owner_user_id AS "ownerUserId", c.updated_at AS "campaignUpdatedAt", c.channels,
           u.created_at AS "createdAt", u.account_status AS "accountStatus",
           u.email_verified AS "emailVerified", u.phone_verified AS "phoneVerified",
           u.business_identity_applicable AS "businessIdentityApplicable",
           u.business_identity_verified AS "businessIdentityVerified",
           (SELECT count(*)::int FROM campaigns previous WHERE previous.owner_user_id=c.owner_user_id AND previous.id<>c.id) AS "previousCampaignCount",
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
        // No sent-volume, complaint, or opt-out-spike history exists yet; those rules are skipped.
        payloadMetadata: { linkCount: countLinkReferences(messageResult.rows), attachmentCount: 0 },
        assignedRecipientsMeetConsent: consentAllowed,
      });

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO campaign_risk_assessments
           (campaign_id, owner_user_id, campaign_updated_at, risk_score, risk_level, recommended_action,
            flags, rule_set_version, assessed_at, assessment_status, is_held)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [campaignId, ownerUserId, campaign.campaignUpdatedAt, result.riskScore, result.riskLevel,
          result.recommendedAction, JSON.stringify(result.flags), result.ruleSetVersion, assessedAt,
          result.assessmentStatus, result.isHeld],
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
