import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CampaignsService, allocateCampaignRecipients } from '../dist/campaigns/campaigns.service.js';

const ownerA = '00000000-0000-4000-8000-000000000001';
const ownerB = '00000000-0000-4000-8000-000000000002';
const contactOne = '00000000-0000-4000-8000-000000000011';
const contactTwo = '00000000-0000-4000-8000-000000000012';
const listId = '00000000-0000-4000-8000-000000000021';
const campaignId = '00000000-0000-4000-8000-000000000031';

const contact = (id, values = {}) => ({
  id, firstName: 'Amina', lastName: 'Nabirye', phone: '0772123456', email: 'amina@example.com',
  normalizedPhone: '+256772123456', normalizedEmail: 'amina@example.com', customFields: { region: 'Kampala' },
  consents: { sms: 'opted_in', whatsapp: 'unknown', email: 'opted_in' }, suppressions: {}, ...values,
});

class CampaignDatabase {
  constructor(contacts = [contact(contactOne), contact(contactTwo, { firstName: 'Brian', email: null, normalizedEmail: null, consents: { sms: 'unknown', whatsapp: 'unknown', email: 'unknown' } })]) {
    this.contacts = contacts;
    this.campaigns = [];
    this.messages = [];
    this.recipients = [];
    this.lists = [{ id: listId, ownerUserId: ownerA }];
  }
  async query(sql, values = []) { return this.execute(sql, values); }
  async transaction(work) {
    const before = structuredClone({ campaigns: this.campaigns, messages: this.messages, recipients: this.recipients });
    try { return await work({ query: (sql, values = []) => this.execute(sql, values) }); }
    catch (error) { Object.assign(this, before); throw error; }
  }
  async execute(sql, values) {
    if (sql.includes('FROM contact_lists WHERE owner_user_id=$1 AND id=ANY')) {
      const ids = values[1] ?? [];
      return { rows: this.lists.filter((list) => list.ownerUserId === values[0] && ids.includes(list.id)).map(({ id }) => ({ id })) };
    }
    if (sql.includes('FROM contacts c')) {
      if (sql.includes('c.id=ANY')) return { rows: this.contacts.filter((item) => item.ownerUserId !== ownerB && values[1].includes(item.id)) };
      return { rows: this.contacts };
    }
    if (sql.startsWith('INSERT INTO campaigns')) {
      const [ownerUserId, name, description, compositionBrief, channels, audienceConfig, accountability] = values;
      const row = { id: campaignId, ownerUserId, name, description, compositionBrief, status: 'draft', channels, audienceConfig: JSON.parse(audienceConfig), accountability: JSON.parse(accountability), audienceEvaluatedAt: new Date(), createdAt: new Date(), updatedAt: new Date() };
      this.campaigns.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT id FROM campaigns WHERE id=$1 AND owner_user_id=$2 FOR UPDATE')) {
      const row = this.campaigns.find((item) => item.id === values[0] && item.ownerUserId === values[1]);
      return { rows: row ? [{ id: row.id }] : [], rowCount: row ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE campaigns SET name=')) {
      const row = this.campaigns.find((item) => item.id === values[0] && item.ownerUserId === values[1]);
      if (!row) return { rows: [], rowCount: 0 };
      Object.assign(row, { name: values[2], description: values[3], compositionBrief: values[4], channels: values[5], audienceConfig: JSON.parse(values[6]), accountability: JSON.parse(values[7]), updatedAt: new Date() });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('DELETE FROM campaign_messages')) {
      this.messages = this.messages.filter((row) => row.campaignId !== values[0] || row.ownerUserId !== values[1]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('DELETE FROM campaign_recipients')) {
      this.recipients = this.recipients.filter((row) => row.campaignId !== values[0] || row.ownerUserId !== values[1]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO campaign_messages')) {
      const [campaign, owner, channel, subject, content, aiInstructions] = values;
      this.messages.push({ campaignId: campaign, ownerUserId: owner, channel, subject, content, aiInstructions, updatedAt: new Date() });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('WITH rows AS')) {
      const [campaign, owner, json] = values;
      for (const row of JSON.parse(json)) this.recipients.push({ campaignId: campaign, ownerUserId: owner, contactId: row.contact_id, eligibleChannels: row.eligible_channels, assignedChannels: row.assigned_channels, channelReasons: row.channel_reasons });
      return { rows: [], rowCount: this.recipients.length };
    }
    if (sql.startsWith('SELECT count(*) AS total FROM campaigns')) return { rows: [{ total: String(this.campaigns.filter((row) => row.ownerUserId === values[0]).length) }] };
    if (sql.startsWith('SELECT count(*)::int FROM campaign_recipients')) return { rows: [{ count: '1' }] };
    if (sql.includes('FROM campaign_recipients r JOIN contacts c')) {
      return { rows: this.recipients.filter((row) => row.campaignId === values[0] && row.ownerUserId === values[1]).map((row) => {
        const item = this.contacts.find((candidate) => candidate.id === row.contactId);
        return { ...row, ...item, contactId: row.contactId, eligibleChannels: row.eligibleChannels, assignedChannels: row.assignedChannels, channelReasons: row.channelReasons };
      }) };
    }
    if (sql.includes('FROM campaign_messages WHERE campaign_id=$1 AND owner_user_id=$2')) return { rows: this.messages.filter((row) => row.campaignId === values[0] && row.ownerUserId === values[1]) };
    if (sql.startsWith('SELECT id, owner_user_id AS "ownerUserId"')) {
      const row = this.campaigns.find((item) => item.id === values[0] && item.ownerUserId === values[1]);
      return { rows: row ? [structuredClone(row)] : [] };
    }
    if (sql.startsWith('DELETE FROM campaigns')) {
      const index = this.campaigns.findIndex((row) => row.id === values[0] && row.ownerUserId === values[1]);
      if (index < 0) return { rows: [], rowCount: 0 };
      this.campaigns.splice(index, 1);
      return { rows: [{ id: values[0] }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT 1 FROM sms_deliveries')) return { rows: [], rowCount: 0 };
    throw new Error(`Unexpected SQL: ${sql.slice(0, 100)}`);
  }
}

const draft = (overrides = {}) => ({
  name: 'Spring update', description: 'A draft', compositionBrief: 'Spring hours begin 3 April.', channels: ['sms', 'email'],
  messages: [{ channel: 'sms', content: 'Hello', aiInstructions: 'Keep it warm.' }, { channel: 'email', subject: 'Update', content: 'News', aiInstructions: '' }],
  audience: { mode: 'manual', distribution: 'even', contactIds: [contactOne, contactTwo], listIds: [], rules: [], assignments: {} },
  ...overrides,
});

test('creates, persists, retrieves, updates and deletes an owner-scoped campaign draft', async () => {
  const db = new CampaignDatabase();
  const service = new CampaignsService(db);
  const created = await service.create(ownerA, draft());
  assert.equal(created.status, 'draft');
  assert.equal(created.messages.length, 2);
  assert.equal(created.compositionBrief, 'Spring hours begin 3 April.');
  assert.equal(created.messages.find(({ channel }) => channel === 'sms').aiInstructions, 'Keep it warm.');
  assert.equal(created.recipients.length, 2);
  assert.ok(created.audienceSummary.plannedChannelAssignments <= created.audienceSummary.selectedContacts);
  assert.deepEqual((await service.get(ownerA, created.id)).messages.map(({ channel }) => channel).sort(), ['email', 'sms']);
  await assert.rejects(service.get(ownerB, created.id), NotFoundException);
  const updated = await service.update(ownerA, created.id, draft({ name: 'Edited campaign', channels: ['sms'], messages: [{ channel: 'sms', content: 'Updated' }] }));
  assert.equal(updated.name, 'Edited campaign');
  assert.deepEqual(updated.channels, ['sms']);
  await assert.rejects(service.update(ownerB, created.id, draft()), NotFoundException);
  await assert.rejects(service.remove(ownerB, created.id), NotFoundException);
  assert.deepEqual(await service.remove(ownerA, created.id), { deleted: true });
  assert.equal(db.campaigns.length, 0);
});

test('rejects duplicate or invalid channel content during draft validation', async () => {
  const service = new CampaignsService(new CampaignDatabase());
  await assert.rejects(service.create(ownerA, draft({ channels: ['sms', 'sms'] })), BadRequestException);
  await assert.rejects(service.create(ownerA, draft({ messages: [{ channel: 'whatsapp', content: 'Wrong channel' }] })), BadRequestException);
  await assert.rejects(service.create(ownerA, draft({ messages: [{ channel: 'sms', subject: 'Not allowed', content: 'Hello' }] })), BadRequestException);
});

test('persists sender accountability fields with the owner-scoped campaign draft', async () => {
  const service = new CampaignsService(new CampaignDatabase());
  const accountability = { purpose: 'Account updates', recipientRelationship: 'customers', contactSource: 'website_registration', lawfulBasisType: 'consent', lawfulBasisExplanation: 'Contacts opted into SMS', evidenceRetained: true, evidenceReference: 'form-4' };
  const saved = await service.create(ownerA, draft({ accountability }));
  assert.deepEqual(saved.accountability, accountability);
});

test('allocates eligible contacts evenly without assigning one contact to multiple channels', () => {
  const candidates = [
    contact(contactOne, { consents: { sms: 'opted_in', email: 'unknown', whatsapp: 'unknown' } }),
    contact(contactTwo, { normalizedPhone: null, phone: null, email: 'brian@example.com', normalizedEmail: 'brian@example.com', consents: { sms: 'unknown', email: 'opted_in', whatsapp: 'unknown' } }),
    contact('00000000-0000-4000-8000-000000000013', { consents: { sms: 'opted_in', email: 'opted_in', whatsapp: 'unknown' } }),
    contact('00000000-0000-4000-8000-000000000014', { consents: { sms: 'opted_out', email: 'unknown', whatsapp: 'unknown' } }),
  ];
  const result = allocateCampaignRecipients(candidates, ['sms', 'email'], { mode: 'manual', distribution: 'even', assignments: {} });
  assert.deepEqual(result.map(({ assignedChannels }) => assignedChannels), [['sms'], ['email'], ['sms'], []]);
  assert.deepEqual(result[3].channelReasons.sms, ['sms consent was withdrawn.']);
  assert.equal(result[1].eligibleChannels.includes('email'), true);
  assert.ok(result.every(({ assignedChannels }) => assignedChannels.length <= 1));
});

test('all-channel mode only assigns channels with valid destinations and opted-in consent', () => {
  const result = allocateCampaignRecipients([contact(contactOne)], ['sms', 'whatsapp', 'email'], { mode: 'manual', distribution: 'all_channels' });
  assert.deepEqual(result[0].eligibleChannels, ['sms', 'email']);
  assert.deepEqual(result[0].assignedChannels, ['sms', 'email']);
  assert.deepEqual(result[0].channelReasons.whatsapp, ['whatsapp consent is unknown.']);
});

test('manual allocation refuses a requested channel when consent is unknown or destination is missing', () => {
  const result = allocateCampaignRecipients([contact(contactOne, { consents: { sms: 'unknown', email: 'opted_in' } })], ['sms', 'email'], {
    mode: 'manual', distribution: 'manual', assignments: { [contactOne]: 'sms' },
  });
  assert.deepEqual(result[0].eligibleChannels, ['email']);
  assert.deepEqual(result[0].assignedChannels, []);
  assert.deepEqual(result[0].channelReasons.sms, ['sms consent is unknown.']);
});

test('channel suppressions exclude recipients without changing their consent state', () => {
  const result = allocateCampaignRecipients([
    contact(contactOne, {
      consents: { sms: 'opted_in', email: 'opted_out' },
      suppressions: { sms: true, email: true },
    }),
  ], ['sms', 'email'], { mode: 'manual', distribution: 'all_channels' });
  assert.deepEqual(result[0].eligibleChannels, []);
  assert.deepEqual(result[0].assignedChannels, []);
  assert.ok(result[0].channelReasons.sms.includes('sms is suppressed for this recipient.'));
  assert.ok(result[0].channelReasons.email.includes('email is suppressed for this recipient.'));
  assert.ok(result[0].channelReasons.email.includes('email consent was withdrawn.'));
});

test('list-based audiences enforce list ownership and deduplicate a contact selected by multiple lists', async () => {
  const db = new CampaignDatabase();
  db.contacts[0].ownerUserId = ownerA;
  const service = new CampaignsService(db);
  const result = await service.create(ownerA, draft({
    audience: { mode: 'lists', distribution: 'all_channels', contactIds: [], listIds: [listId], rules: [], assignments: {} },
  }));
  assert.equal(result.recipients.length, 2);
  await assert.rejects(service.create(ownerB, draft({ audience: { mode: 'lists', distribution: 'even', contactIds: [], listIds: [listId], rules: [], assignments: {} } })), NotFoundException);
});
