import test from 'node:test';
import assert from 'node:assert/strict';
import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AuthenticationGuard } from '../dist/auth/authentication.guard.js';
import { TrustSafetyController } from '../dist/trust-safety/trust-safety.controller.js';
import { assessCampaignRisk, DEFAULT_TRUST_SAFETY_RULES } from '../dist/trust-safety/risk-assessment.engine.js';
import { TrustSafetyService } from '../dist/trust-safety/trust-safety.service.js';

const now = new Date('2026-12-20T12:00:00.000Z');
const ownerA = '00000000-0000-4000-8000-000000000001';
const ownerB = '00000000-0000-4000-8000-000000000002';
const campaignId = '00000000-0000-4000-8000-000000000031';
const oldAccount = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
const baseInput = (overrides = {}) => ({
  assessedAt: now,
  sender: { createdAt: oldAccount, accountStatus: 'active', emailVerified: true, phoneVerified: true, businessIdentityApplicable: false },
  audienceSize: 20,
  channels: ['sms'],
  previousCampaignCount: 2,
  assignedRecipientsMeetConsent: true,
  ...overrides,
});

test('scores each available risk rule once with the configured points', async (t) => {
  const cases = [
    ['account younger than seven days', { sender: { createdAt: new Date(now.getTime() - 6 * 86400000) } }, 'account_under_7_days', 15],
    ['unverified phone or email', { sender: { emailVerified: false, phoneVerified: false } }, 'contact_method_unverified', 10],
    ['applicable business identity is not verified', { sender: { businessIdentityApplicable: true, businessIdentityVerified: false } }, 'business_identity_unverified', 10],
    ['first campaign audience exceeds 100', { previousCampaignCount: 0, audienceSize: 101 }, 'first_campaign_over_100', 10],
    ['normal volume exceeds five times baseline', { establishedNormalVolume: 20, audienceSize: 101 }, 'volume_over_established_normal', 15],
    ['recent substantiated abuse complaint', { recentSubstantiatedAbuseComplaintCount: 1 }, 'recent_substantiated_abuse_complaint', 25],
    ['repeated unusual spikes', { repeatedUnusualOptOutOrComplaintSpikes: true }, 'repeated_unusual_spikes', 15],
    ['link metadata', { payloadMetadata: { linkCount: 1, attachmentCount: 0 } }, 'campaign_contains_link', 5],
    ['attachment metadata', { payloadMetadata: { linkCount: 0, attachmentCount: 1 } }, 'campaign_contains_attachment', 5],
    ['multiple links or attachments metadata', { payloadMetadata: { linkCount: 2, attachmentCount: 0 } }, 'multiple_links_or_attachments', 5],
  ];
  for (const [name, override, code, points] of cases) await t.test(name, () => {
    const result = assessCampaignRisk(baseInput({ ...override, sender: { ...baseInput().sender, ...(override.sender ?? {}) } }));
    const flag = result.flags.find((entry) => entry.code === code);
    assert.ok(flag, `expected ${code}`);
    assert.equal(flag.points, points);
    assert.ok(flag.explanation.length > 0);
  });
});

test('first-campaign audience thresholds are mutually exclusive and use strict greater-than boundaries', () => {
  const expected = [[100, undefined], [101, 'first_campaign_over_100'], [500, 'first_campaign_over_100'], [501, 'first_campaign_over_500'], [2000, 'first_campaign_over_500'], [2001, 'first_campaign_over_2000']];
  for (const [audienceSize, expectedCode] of expected) {
    const result = assessCampaignRisk(baseInput({ previousCampaignCount: 0, audienceSize }));
    const firstCampaignFlags = result.flags.filter((flag) => flag.code.startsWith('first_campaign_over_'));
    assert.equal(firstCampaignFlags.length, expectedCode ? 1 : 0);
    assert.equal(firstCampaignFlags[0]?.code, expectedCode);
  }
});

test('skips risk rules when historical or verification data is unavailable', () => {
  const result = assessCampaignRisk({ assessedAt: now, sender: {}, audienceSize: 5000, channels: ['sms'], payloadMetadata: null });
  assert.equal(result.riskScore, 0);
  assert.deepEqual(result.flags, []);
  assert.equal(result.recommendedAction, 'allow');
});

test('does not duplicate flags and caps the risk score at 100', () => {
  const result = assessCampaignRisk(baseInput({
    sender: { createdAt: new Date(now.getTime() - 86400000), emailVerified: false, phoneVerified: false, businessIdentityApplicable: true, businessIdentityVerified: false },
    previousCampaignCount: 0, audienceSize: 4000, establishedNormalVolume: 10,
    recentSubstantiatedAbuseComplaintCount: 3, repeatedUnusualOptOutOrComplaintSpikes: true,
    payloadMetadata: { linkCount: 2, attachmentCount: 1 },
  }));
  assert.equal(result.riskScore, 100);
  assert.equal(result.flags.filter((flag) => flag.code === 'contact_method_unverified').length, 1);
  assert.equal(result.flags.filter((flag) => flag.code.startsWith('first_campaign_over_')).length, 1);
});

test('uses configurable rule points and the four action thresholds', () => {
  const scoreWithYoungAccount = (points) => assessCampaignRisk(
    baseInput({ sender: { createdAt: new Date(now.getTime() - 86400000) } }),
    { ...DEFAULT_TRUST_SAFETY_RULES, points: { ...DEFAULT_TRUST_SAFETY_RULES.points, newAccount: points } },
  );
  assert.equal(scoreWithYoungAccount(24).recommendedAction, 'allow');
  assert.equal(scoreWithYoungAccount(25).recommendedAction, 'additional_verification');
  assert.equal(scoreWithYoungAccount(50).recommendedAction, 'manual_review');
  assert.equal(scoreWithYoungAccount(70).recommendedAction, 'hold_pending_investigation');
});

test('hard restrictions override a low score and hold the campaign', () => {
  const suspended = assessCampaignRisk(baseInput({ sender: { accountStatus: 'suspended' } }));
  assert.equal(suspended.riskScore, 0);
  assert.equal(suspended.riskLevel, 'restricted');
  assert.equal(suspended.recommendedAction, 'resolve_restrictions');
  assert.equal(suspended.isHeld, true);
  const staleConsent = assessCampaignRisk(baseInput({ assignedRecipientsMeetConsent: false }));
  assert.equal(staleConsent.riskScore, 0);
  assert.equal(staleConsent.isHeld, true);
  assert.equal(staleConsent.flags[0].hardRestriction, true);
});

test('campaign assessment, history, and dispatch authorization are owner-scoped and authenticated', async () => {
  const guards = Reflect.getMetadata(GUARDS_METADATA, TrustSafetyController) ?? [];
  assert.ok(guards.includes(AuthenticationGuard));
  const db = new TrustSafetyDatabase();
  const service = new TrustSafetyService(db);

  const first = await service.assessCampaign(ownerA, campaignId);
  assert.equal(first.recommendedAction, 'allow');
  assert.equal(first.isHeld, false);
  assert.equal((await service.evaluateDispatchAuthorization(ownerA, campaignId)).authorized, true);

  db.campaign.updatedAt = new Date(now.getTime() + 1000);
  db.campaign.riskHeld = true;
  const second = await service.assessCampaign(ownerA, campaignId);
  assert.notEqual(first.id, second.id);
  assert.equal(db.assessments.length, 2, 'reassessment appends a new immutable record');
  assert.equal((await service.history(ownerA, campaignId)).data.length, 2);
  assert.equal((await service.latest(ownerA, campaignId)).assessment.isCurrent, true);

  await assert.rejects(service.latest(ownerB, campaignId), NotFoundException);
  await assert.rejects(service.assessCampaign(ownerB, campaignId), NotFoundException);
});

test('dispatch authorization blocks holds, suspended senders, and consent changes', async () => {
  const db = new TrustSafetyDatabase();
  const service = new TrustSafetyService(db);
  await service.assessCampaign(ownerA, campaignId);
  db.campaign.riskHeld = true;
  assert.equal((await service.evaluateDispatchAuthorization(ownerA, campaignId)).reason, 'campaign_is_held_or_unassessed');
  db.campaign.riskHeld = false;
  db.campaign.accountStatus = 'suspended';
  assert.equal((await service.evaluateDispatchAuthorization(ownerA, campaignId)).reason, 'sender_account_suspended');
  db.campaign.accountStatus = 'active';
  db.invalidEligibility = true;
  assert.equal((await service.evaluateDispatchAuthorization(ownerA, campaignId)).reason, 'recipient_consent_or_eligibility_changed');
});

test('link and attachment risk checks consume metadata only and never fetch or inspect attachment content', () => {
  const originalFetch = global.fetch;
  global.fetch = () => { throw new Error('Risk assessment must never perform network requests.'); };
  try {
    const result = assessCampaignRisk(baseInput({ payloadMetadata: { linkCount: 3, attachmentCount: 2 } }));
    assert.ok(result.flags.some((flag) => flag.code === 'campaign_contains_link'));
    assert.ok(result.flags.some((flag) => flag.code === 'campaign_contains_attachment'));
    assert.ok(result.flags.some((flag) => flag.code === 'multiple_links_or_attachments'));
  } finally { global.fetch = originalFetch; }
});

class TrustSafetyDatabase {
  constructor() {
    this.campaign = {
      id: campaignId, ownerUserId: ownerA, channels: ['sms'], updatedAt: now, createdAt: new Date(now.getTime() - 30 * 86400000),
      accountStatus: 'active', emailVerified: null, phoneVerified: null, businessIdentityApplicable: null,
      businessIdentityVerified: null, previousCampaignCount: 1, audienceSize: 0, riskHeld: true,
    };
    this.assessments = [];
    this.invalidEligibility = false;
  }
  async transaction(work) { return work({ query: (sql, values = []) => this.execute(sql, values) }); }
  async query(sql, values = []) { return this.execute(sql, values); }
  async execute(sql, values) {
    if (sql.includes('FROM campaigns c JOIN users u') && sql.includes('FOR UPDATE OF c')) {
      return { rows: this.campaign.id === values[0] && this.campaign.ownerUserId === values[1] ? [{ ...this.campaign, campaignUpdatedAt: this.campaign.updatedAt }] : [] };
    }
    if (sql.includes('FROM campaigns c JOIN users u') && sql.includes('WHERE c.id=$1 AND c.owner_user_id=$2')) {
      return { rows: this.campaign.id === values[0] && this.campaign.ownerUserId === values[1] ? [{ updatedAt: this.campaign.updatedAt, riskHeld: this.campaign.riskHeld, accountStatus: this.campaign.accountStatus }] : [] };
    }
    if (sql.includes('FROM campaign_messages')) return { rows: [{ content: 'Notice without a link.' }] };
    if (sql.includes('SELECT EXISTS')) return { rows: [{ invalid: this.invalidEligibility }] };
    if (sql.startsWith('INSERT INTO campaign_risk_assessments')) {
      const [campaign, owner, campaignUpdatedAt, riskScore, riskLevel, recommendedAction, flags, ruleSetVersion, assessedAt, assessmentStatus, isHeld] = values;
      const row = { id: `assessment-${this.assessments.length + 1}`, campaignId: campaign, ownerUserId: owner, campaignUpdatedAt, riskScore, riskLevel, recommendedAction, flags: JSON.parse(flags), ruleSetVersion, assessedAt, assessmentStatus, isHeld };
      this.assessments.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE campaigns SET risk_held')) {
      this.campaign.riskHeld = values[2];
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('FROM campaign_risk_assessments')) {
      const rows = this.assessments.filter((row) => row.campaignId === values[0] && row.ownerUserId === values[1]).sort((a, b) => b.assessedAt - a.assessedAt);
      const selected = sql.includes('LIMIT 1') && !sql.includes('LIMIT 100') ? rows.slice(0, 1) : rows.slice(0, 100);
      return { rows: selected };
    }
    throw new Error(`Unexpected SQL: ${sql.slice(0, 120)}`);
  }
}
