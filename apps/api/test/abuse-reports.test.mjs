import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AuthenticationGuard } from '../dist/auth/authentication.guard.js';
import { AbuseReportsAdminController, RecipientAbuseReportsController } from '../dist/trust-safety/abuse-reports.controller.js';
import { AbuseReportsService } from '../dist/trust-safety/abuse-reports.service.js';

const senderId = '00000000-0000-4000-8000-000000000001';
const adminId = '00000000-0000-4000-8000-000000000002';
const campaignId = '00000000-0000-4000-8000-000000000031';
const contactId = '00000000-0000-4000-8000-000000000041';
const reportId = '00000000-0000-4000-8000-000000000051';

class ReportsDatabase {
  constructor() {
    this.reports = [];
    this.suppressions = [];
    this.flags = [];
    this.contactMatches = [contactId];
    this.campaign = { senderUserId: senderId, channels: ['sms', 'email'] };
    this.riskInvalidations = [];
  }
  async transaction(work) { return work({ query: (sql, values = []) => this.execute(sql, values) }); }
  async query(sql, values = []) { return this.execute(sql, values); }
  async execute(sql, values) {
    if (sql.includes('FROM campaigns WHERE id=$1')) {
      return { rows: values[0] === campaignId ? [this.campaign] : [] };
    }
    if (sql.includes('FROM campaign_recipients r')) {
      this.identityLookupValues = values;
      return { rows: this.contactMatches.map((id) => ({ id })) };
    }
    if (sql.startsWith('INSERT INTO abuse_reports')) {
      const [campaign, sender, channel, category, description, reporter] = values;
      const existing = reporter && this.reports.find((row) => row.campaignId === campaign && row.reporterContactId === reporter);
      if (existing) return { rows: [] };
      const row = { id: reportId, campaignId: campaign, senderUserId: sender, channel, category, description, reporterContactId: reporter };
      this.reports.push(row);
      this.insertReportValues = values;
      return { rows: [{ id: row.id }] };
    }
    if (sql.startsWith('SELECT id FROM abuse_reports')) {
      const row = this.reports.find((item) => item.campaignId === values[0] && item.reporterContactId === values[1]);
      return { rows: row ? [{ id: row.id }] : [] };
    }
    if (sql.includes('INSERT INTO contact_channel_suppressions')) {
      this.suppressionValues = values;
      if (!this.suppressions.some((row) => row.contactId === values[0][0] && row.channel === values[1])) {
        this.suppressions.push({ contactId: values[0][0], channel: values[1], reportId: values[2] });
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('UPDATE abuse_reports')) {
      if (values[0] !== reportId) return { rows: [] };
      return { rows: [{ id: reportId, status: values[1], decision: values[2], investigationNotes: values[3] }] };
    }
    if (sql.includes('SELECT sender_user_id AS "senderUserId", status, decision')) {
      return { rows: [{ senderUserId: senderId, status: 'investigating', decision: null }] };
    }
    if (sql.includes('SELECT sender_user_id AS "senderUserId", status') && sql.includes('trust_safety_sender_review_flags')) {
      return { rows: [{ senderUserId: senderId, status: 'pending' }] };
    }
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
    if (sql.includes('SELECT 1 FROM abuse_reports')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
    if (sql.startsWith('INSERT INTO trust_safety_sender_review_flags')) {
      this.flags.push(values);
      return { rows: [{ id: 'flag-1', status: 'pending' }] };
    }
    if (sql.startsWith('UPDATE campaigns SET risk_held=true')) {
      this.riskInvalidations.push(values[0]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('UPDATE trust_safety_sender_review_flags')) {
      return { rows: [{ id: values[0], status: values[1] }] };
    }
    throw new Error(`Unexpected SQL: ${sql}`);
  }
}

const report = (overrides = {}) => ({
  campaignId,
  channel: 'sms',
  category: 'unsolicited_messaging',
  reportingIdentity: '0772 123456',
  requestSuppression: true,
  ...overrides,
});

test('recipient report links only to an existing campaign recipient and stores no submitted identity', async () => {
  const db = new ReportsDatabase();
  const result = await new AbuseReportsService(db).create(report());
  assert.deepEqual(result, { submitted: true, suppressionRequested: true });
  assert.equal(db.reports[0].reporterContactId, contactId);
  assert.equal(db.insertReportValues.includes('0772 123456'), false);
  assert.equal(db.identityLookupValues[3], '+256772123456');
  assert.deepEqual(db.suppressions, [{ contactId, channel: 'sms', reportId }]);
});

test('duplicate reporter submissions for a campaign do not create another report and suppression is idempotent', async () => {
  const db = new ReportsDatabase();
  const service = new AbuseReportsService(db);
  await service.create(report());
  await service.create(report({ description: 'Second report attempt.' }));
  assert.equal(db.reports.length, 1);
  assert.equal(db.suppressions.length, 1);
});

test('unmatched reports are retained without linking identity or applying suppression', async () => {
  const db = new ReportsDatabase();
  db.contactMatches = [];
  const result = await new AbuseReportsService(db).create(report());
  assert.deepEqual(result, { submitted: true, suppressionRequested: true });
  assert.equal(db.reports[0].reporterContactId, null);
  assert.equal(db.suppressions.length, 0);
  assert.deepEqual(db.riskInvalidations, [], 'an unverified report does not affect sender risk or campaign holds');
});

test('invalid channel identities and unselected campaign channels are rejected', async () => {
  const service = new AbuseReportsService(new ReportsDatabase());
  await assert.rejects(service.create(report({ channel: 'email', reportingIdentity: 'not-an-email' })), BadRequestException);
  await assert.rejects(service.create(report({ channel: 'whatsapp' })), NotFoundException);
});

test('admin report decisions require a decision when resolving and sender flags use review workflow', async () => {
  const db = new ReportsDatabase();
  const service = new AbuseReportsService(db);
  await assert.rejects(service.adminUpdate(reportId, adminId, { status: 'resolved' }), BadRequestException);
  const updated = await service.adminUpdate(reportId, adminId, {
    status: 'resolved', decision: 'confirmed', investigationNotes: 'Reviewed evidence.',
  });
  assert.equal(updated.decision, 'confirmed');
  assert.deepEqual(db.riskInvalidations, [senderId]);
  assert.equal((await service.flagSenderForReview(senderId, adminId, {
    reportId, reason: 'Requires review.',
  })).status, 'pending');
  assert.equal(db.flags[0][0], senderId);
  assert.deepEqual(db.riskInvalidations, [senderId, senderId]);
});

test('public report endpoint is available without authentication while admin endpoints require an admin', async () => {
  const reports = new AbuseReportsService(new ReportsDatabase());
  const publicController = new RecipientAbuseReportsController(reports);
  assert.deepEqual(await publicController.create(report()), { submitted: true, suppressionRequested: true });
  const adminController = new AbuseReportsAdminController(reports);
  assert.throws(() => adminController.list({ id: senderId, role: 'user' }, '50'), ForbiddenException);
  assert.ok((Reflect.getMetadata(GUARDS_METADATA, AbuseReportsAdminController) ?? []).includes(AuthenticationGuard));
});
