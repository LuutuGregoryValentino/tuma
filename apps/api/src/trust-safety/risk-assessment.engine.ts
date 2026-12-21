export type RiskFlag = {
  code: string;
  points: number;
  explanation: string;
  hardRestriction: boolean;
};

export type TrustSafetyRuleSet = {
  version: string;
  points: {
    newAccount: number;
    unverifiedContactMethod: number;
    unverifiedBusiness: number;
    firstAudienceOver100: number;
    firstAudienceOver500: number;
    firstAudienceOver2000: number;
    volumeOverNormal: number;
    substantiatedComplaint: number;
    repeatedUnusualSpikes: number;
    linkPresent: number;
    attachmentPresent: number;
    multipleLinksOrAttachments: number;
    missingPurpose: number;
    missingContactSource: number;
    missingLawfulBasis: number;
    evidenceUnavailable: number;
    inconsistentDeclaration: number;
    confirmedAbuseFinding: number;
    senderReviewFlag: number;
  };
  thresholds: { additionalVerification: number; manualReview: number; hold: number };
  normalVolumeMultiplier: number;
};

export const DEFAULT_TRUST_SAFETY_RULES: TrustSafetyRuleSet = {
  version: 'campaign-risk-v1',
  points: {
    newAccount: 15,
    unverifiedContactMethod: 10,
    unverifiedBusiness: 10,
    firstAudienceOver100: 10,
    firstAudienceOver500: 20,
    firstAudienceOver2000: 30,
    volumeOverNormal: 15,
    substantiatedComplaint: 25,
    repeatedUnusualSpikes: 15,
    linkPresent: 5,
    attachmentPresent: 5,
    multipleLinksOrAttachments: 5,
    missingPurpose: 10,
    missingContactSource: 10,
    missingLawfulBasis: 15,
    evidenceUnavailable: 25,
    inconsistentDeclaration: 25,
    confirmedAbuseFinding: 25,
    senderReviewFlag: 25,
  },
  thresholds: { additionalVerification: 25, manualReview: 50, hold: 70 },
  normalVolumeMultiplier: 5,
};

export type RiskAssessmentInput = {
  assessedAt: Date;
  sender: {
    createdAt?: Date | string | null;
    emailVerified?: boolean | null;
    phoneVerified?: boolean | null;
    businessIdentityApplicable?: boolean | null;
    businessIdentityVerified?: boolean | null;
    accountStatus?: 'active' | 'suspended' | string | null;
  };
  audienceSize: number;
  channels: readonly ('sms' | 'whatsapp' | 'email')[];
  previousCampaignCount?: number | null;
  establishedNormalVolume?: number | null;
  recentSubstantiatedAbuseComplaintCount?: number | null;
  confirmedAbuseFindingCount?: number | null;
  senderReviewFlagCount?: number | null;
  repeatedUnusualOptOutOrComplaintSpikes?: boolean | null;
  payloadMetadata?: { linkCount?: number | null; attachmentCount?: number | null } | null;
  assignedRecipientsMeetConsent?: boolean | null;
  senderDeclarationConfirmed?: boolean | null;
  accountability?: {
    purpose?: string | null;
    contactSource?: string | null;
    lawfulBasisExplanation?: string | null;
    evidenceRetained?: boolean | null;
    consentEvidenceConsistent?: boolean | null;
  } | null;
};

export type RiskAssessmentResult = {
  riskScore: number;
  riskLevel: 'low' | 'additional_verification' | 'manual_review' | 'hold' | 'restricted';
  recommendedAction: 'allow' | 'additional_verification' | 'manual_review' | 'hold_pending_investigation' | 'resolve_restrictions';
  flags: RiskFlag[];
  ruleSetVersion: string;
  assessmentStatus: 'completed' | 'restricted';
  isHeld: boolean;
};

function positiveNumber(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

function nonnegativeCount(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

export function assessCampaignRisk(
  input: RiskAssessmentInput,
  rules: TrustSafetyRuleSet = DEFAULT_TRUST_SAFETY_RULES,
): RiskAssessmentResult {
  const flags = new Map<string, RiskFlag>();
  const add = (code: string, points: number, explanation: string, hardRestriction = false) => {
    if (!flags.has(code)) flags.set(code, { code, points: hardRestriction ? 0 : points, explanation, hardRestriction });
  };

  if (input.sender.createdAt) {
    const createdAt = input.sender.createdAt instanceof Date ? input.sender.createdAt : new Date(input.sender.createdAt);
    const accountAge = input.assessedAt.getTime() - createdAt.getTime();
    if (Number.isFinite(accountAge) && accountAge >= 0 && accountAge < 7 * 24 * 60 * 60 * 1000) {
      add('account_under_7_days', rules.points.newAccount, 'The sender account is less than 7 days old.');
    }
  }

  if (input.sender.emailVerified === false || input.sender.phoneVerified === false) {
    add('contact_method_unverified', rules.points.unverifiedContactMethod, 'The sender has an email address or phone number that is not verified.');
  }
  if (input.sender.businessIdentityApplicable === true && input.sender.businessIdentityVerified === false) {
    add('business_identity_unverified', rules.points.unverifiedBusiness, 'Business identity verification is applicable but not complete.');
  }

  if (input.previousCampaignCount === 0) {
    const size = nonnegativeCount(input.audienceSize);
    if (size > 2000) add('first_campaign_over_2000', rules.points.firstAudienceOver2000, 'This is the sender’s first campaign and it exceeds 2,000 recipients.');
    else if (size > 500) add('first_campaign_over_500', rules.points.firstAudienceOver500, 'This is the sender’s first campaign and it exceeds 500 recipients.');
    else if (size > 100) add('first_campaign_over_100', rules.points.firstAudienceOver100, 'This is the sender’s first campaign and it exceeds 100 recipients.');
  }

  const normalVolume = positiveNumber(input.establishedNormalVolume);
  if (normalVolume !== null && input.audienceSize > rules.normalVolumeMultiplier * normalVolume) {
    add('volume_over_established_normal', rules.points.volumeOverNormal, `The audience is more than ${rules.normalVolumeMultiplier}× the sender’s established normal volume.`);
  }
  if ((input.recentSubstantiatedAbuseComplaintCount ?? 0) > 0) {
    add('recent_substantiated_abuse_complaint', rules.points.substantiatedComplaint, 'The sender has recent substantiated abuse complaints.');
  }
  const confirmedAbuseFindingCount = nonnegativeCount(input.confirmedAbuseFindingCount);
  if (confirmedAbuseFindingCount > 0) {
    add('confirmed_abuse_findings', confirmedAbuseFindingCount * rules.points.confirmedAbuseFinding,
      `${confirmedAbuseFindingCount} abuse finding(s) were confirmed by an administrator.`);
  }
  const senderReviewFlagCount = nonnegativeCount(input.senderReviewFlagCount);
  if (senderReviewFlagCount > 0) {
    add('sender_flagged_for_review', senderReviewFlagCount * rules.points.senderReviewFlag,
      `${senderReviewFlagCount} active Trust & Safety review flag(s) require administrator attention.`);
  }
  if (input.repeatedUnusualOptOutOrComplaintSpikes === true) {
    add('repeated_unusual_spikes', rules.points.repeatedUnusualSpikes, 'The sender has repeated unusual opt-out or complaint spikes.');
  }

  const linkCount = nonnegativeCount(input.payloadMetadata?.linkCount);
  const attachmentCount = nonnegativeCount(input.payloadMetadata?.attachmentCount);
  if (linkCount > 0) add('campaign_contains_link', rules.points.linkPresent, 'Campaign payload metadata indicates at least one link.');
  if (attachmentCount > 0) add('campaign_contains_attachment', rules.points.attachmentPresent, 'Campaign payload metadata indicates at least one attachment.');
  if (linkCount + attachmentCount > 1) add('multiple_links_or_attachments', rules.points.multipleLinksOrAttachments, 'Campaign payload metadata indicates multiple links or attachments.');

  const accountability = input.accountability;
  if (!accountability?.purpose?.trim()) add('campaign_purpose_missing', rules.points.missingPurpose, 'The sender has not supplied a campaign purpose.');
  if (!accountability?.contactSource?.trim()) add('contact_source_missing', rules.points.missingContactSource, 'The sender has not identified where the contacts originated.');
  if (!accountability?.lawfulBasisExplanation?.trim()) add('lawful_basis_explanation_missing', rules.points.missingLawfulBasis, 'The sender has not explained the permission or other lawful basis for this campaign.');
  if (accountability?.evidenceRetained === false) add('sender_reports_evidence_unavailable', rules.points.evidenceUnavailable, 'The sender reports that supporting records are not retained; clarification may be needed.');
  if (accountability?.consentEvidenceConsistent === false) add('declaration_inconsistent_with_consent_records', rules.points.inconsistentDeclaration, 'The sender’s declaration does not align with available channel consent records.');

  if (input.sender.accountStatus === 'suspended') {
    add('sender_account_suspended', 0, 'The sender account is suspended. Campaign activity is restricted.', true);
  }
  if (input.assignedRecipientsMeetConsent === false) {
    add('assigned_recipients_fail_current_eligibility', 0, 'At least one assigned recipient no longer meets current contact, consent, or account availability requirements.', true);
  }
  if (input.senderDeclarationConfirmed !== true) {
    add('sender_declaration_missing', 0, 'The required sender declaration has not been recorded for this campaign version.', true);
  }

  const orderedFlags = [...flags.values()];
  const hardRestricted = orderedFlags.some((flag) => flag.hardRestriction);
  const riskScore = Math.min(100, orderedFlags.reduce((score, flag) => score + flag.points, 0));
  let riskLevel: RiskAssessmentResult['riskLevel'];
  let recommendedAction: RiskAssessmentResult['recommendedAction'];
  if (hardRestricted) {
    riskLevel = 'restricted';
    recommendedAction = 'resolve_restrictions';
  } else if (riskScore >= rules.thresholds.hold) {
    riskLevel = 'hold';
    recommendedAction = 'hold_pending_investigation';
  } else if (riskScore >= rules.thresholds.manualReview) {
    riskLevel = 'manual_review';
    recommendedAction = 'manual_review';
  } else if (riskScore >= rules.thresholds.additionalVerification) {
    riskLevel = 'additional_verification';
    recommendedAction = 'additional_verification';
  } else {
    riskLevel = 'low';
    recommendedAction = 'allow';
  }
  const isHeld = hardRestricted || recommendedAction !== 'allow';

  return {
    riskScore,
    riskLevel,
    recommendedAction,
    flags: orderedFlags,
    ruleSetVersion: rules.version,
    assessmentStatus: hardRestricted ? 'restricted' : 'completed',
    isHeld,
  };
}
