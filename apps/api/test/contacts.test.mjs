import test from 'node:test';
import assert from 'node:assert/strict';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ContactsService } from '../dist/contacts/contacts.service.js';
import { ContactListsService } from '../dist/contacts/contact-lists.service.js';
import { CreateContactDto, RecordConsentEventDto } from '../dist/contacts/contact.dto.js';
import { assertHasContactMethod, normalizeContactInput, normalizePhone } from '../dist/contacts/contact-normalization.js';

const ownerA = '00000000-0000-4000-8000-000000000001';
const ownerB = '00000000-0000-4000-8000-000000000002';
const contactId = '00000000-0000-4000-8000-000000000010';
const listId = '00000000-0000-4000-8000-000000000020';
const row = { id: contactId, ownerUserId: ownerA, firstName: 'Amina', lastName: null, phone: '+256772123456', normalizedPhone: '+256772123456', email: null, normalizedEmail: null, customFields: {}, createdAt: new Date(), updatedAt: new Date(), archivedAt: null };

function database({ query = async () => ({ rows: [], rowCount: 0 }), transaction } = {}) {
  return { query, transaction: transaction ?? (async (work) => work({ query })) };
}

test('normalizes Ugandan numbers and email while preserving display phone', () => {
  assert.equal(normalizePhone('0772 123456').normalizedPhone, '+256772123456');
  assert.deepEqual(normalizeContactInput({ phone: '0772 123456', email: '  PERSON@Example.COM ' }).email, 'person@example.com');
  assert.equal(normalizeContactInput({ phone: '0772 123456' }).phone, '0772 123456');
});

test('rejects invalid phone and contacts without a usable method', () => {
  assert.throws(() => normalizePhone('not a number'), BadRequestException);
  assert.throws(() => assertHasContactMethod(null, null), BadRequestException);
});

test('validates DTOs and forbids unsupported request fields through whitelist convention', async () => {
  const invalid = plainToInstance(CreateContactDto, { phone: 'x', ownerUserId: ownerB });
  const errors = await validate(invalid, { whitelist: true, forbidNonWhitelisted: true });
  assert.ok(errors.some((error) => error.property === 'ownerUserId'));
  assert.throws(() => normalizePhone('x'), BadRequestException);
  const event = plainToInstance(RecordConsentEventDto, { channel: 'carrier', eventType: 'granted', source: '' });
  assert.ok((await validate(event)).length > 0);
});

test('creates contact, initializes consent to unknown, and returns owner-scoped duplicate candidates', async () => {
  const calls = [];
  const db = database({
    transaction: async (work) => work({ query: async (sql, values) => {
      calls.push({ sql, values });
      return { rows: sql.includes('INSERT INTO contacts') ? [row] : [], rowCount: 1 };
    } }),
    query: async (sql, values) => {
      calls.push({ sql, values });
      return { rows: [{ id: 'duplicate', firstName: 'Amina', lastName: null, phone: row.phone, email: null, normalizedPhone: row.normalizedPhone, normalizedEmail: null }] };
    },
  });
  const result = await new ContactsService(db).create(ownerA, { phone: '0772 123456' });
  assert.equal(result.possibleDuplicates[0].matchedOn[0], 'phone');
  assert.ok(calls[0].sql.includes('owner_user_id'));
  assert.deepEqual(calls[0].values[0], ownerA);
  assert.ok(calls[1].sql.includes("'unknown'"));
  assert.equal(calls[2].values[0], ownerA);
});

test('retrieves and updates contacts scoped to owner; archive and restore change availability', async () => {
  const statements = [];
  const db = database({ query: async (sql, values) => {
    statements.push({ sql, values });
    return { rows: [{ ...row, archivedAt: sql.includes('archived_at=NULL') ? null : new Date() }], rowCount: 1 };
  } });
  const service = new ContactsService(db);
  await service.get(ownerA, contactId);
  await service.update(ownerA, contactId, { lastName: 'Nabirye' });
  await service.archive(ownerA, contactId);
  await service.restore(ownerA, contactId);
  assert.ok(statements.every(({ sql, values }) => sql.includes('owner_user_id') && values.includes(ownerA)));
  assert.ok(statements.some(({ sql }) => sql.includes('archived_at IS NULL')));
  assert.ok(statements.some(({ sql }) => sql.includes('archived_at IS NOT NULL')));
});

test('does not retrieve another owner contact', async () => {
  const service = new ContactsService(database({ query: async () => ({ rows: [] }) }));
  await assert.rejects(service.get(ownerB, contactId), NotFoundException);
});

test('paginates and searches contacts while excluding archived by default', async () => {
  const statements = [];
  const service = new ContactsService(database({ query: async (sql, values) => {
    statements.push({ sql, values });
    return sql.includes('count(*)') ? { rows: [{ total: '31' }] } : { rows: [row] };
  } }));
  const result = await service.list(ownerA, { q: 'Amina', page: 2, limit: 10, includeArchived: false });
  assert.equal(result.pagination.pageCount, 4);
  assert.ok(statements[0].sql.includes('archived_at IS NULL'));
  assert.ok(statements[0].sql.includes('ILIKE'));
  assert.equal(statements[1].values.at(-2), 10);
  assert.equal(statements[1].values.at(-1), 10);
});

test('filters contacts by archive status, list membership, and contact method on the server', async () => {
  const statements = [];
  const service = new ContactsService(database({ query: async (sql, values) => {
    statements.push({ sql, values });
    return sql.includes('count(*)') ? { rows: [{ total: '3' }] } : { rows: [row] };
  } }));
  const result = await service.list(ownerA, { q: '0772', page: 1, limit: 25, includeArchived: false, status: 'archived', listId, method: 'phone' });
  assert.equal(result.pagination.total, 3);
  assert.ok(statements[0].sql.includes('archived_at IS NOT NULL'));
  assert.ok(statements[0].sql.includes('contact_list_memberships'));
  assert.ok(statements[0].sql.includes('phone IS NOT NULL'));
  assert.equal(statements[0].values[0], ownerA);
  assert.equal(statements[0].values[2], listId);
});

test('returns owner-scoped overview statistics from PostgreSQL aggregates', async () => {
  let call;
  const service = new ContactsService(database({ query: async (sql, values) => {
    call = { sql, values };
    return { rows: [{ total: '12', active: '9', archived: '3', withPhone: '8', withEmail: '7' }] };
  } }));
  assert.deepEqual(await service.stats(ownerA), { total: 12, active: 9, archived: 3, withPhone: 8, withEmail: 7 });
  assert.equal(call.values[0], ownerA);
  assert.ok(call.sql.includes('FILTER (WHERE archived_at IS NULL)'));
});

test('contact details include lists, current consent and consent-event history', async () => {
  const service = new ContactsService(database({ query: async (sql) => {
    if (sql.includes('FROM contacts WHERE id')) return { rows: [row], rowCount: 1 };
    if (sql.includes('FROM contact_list_memberships')) return { rows: [{ id: listId, name: 'VIP' }], rowCount: 1 };
    if (sql.includes('FROM contact_consent_events')) return { rows: [{ id: 'event-1', channel: 'sms', eventType: 'granted', source: 'manual', evidence: {}, occurredAt: new Date() }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  } }));
  const details = await service.details(ownerA, contactId);
  assert.deepEqual(details.lists, [{ id: listId, name: 'VIP' }]);
  assert.equal(details.consents.length, 3);
  assert.equal(details.consents[0].state, 'unknown');
  assert.equal(details.consentHistory[0].eventType, 'granted');
});

test('bulk archive and restore only update contacts owned by the authenticated user', async () => {
  const statements = [];
  const service = new ContactsService(database({ query: async (sql, values) => {
    statements.push({ sql, values });
    return { rows: [{ id: contactId }], rowCount: 1 };
  } }));
  assert.deepEqual(await service.archiveMany(ownerA, [contactId]), { changed: 1 });
  assert.deepEqual(await service.restoreMany(ownerA, [contactId]), { changed: 1 });
  assert.ok(statements.every(({ sql, values }) => sql.includes('owner_user_id=$1') && values[0] === ownerA));
  assert.ok(statements[0].sql.includes('archived_at IS NULL'));
  assert.ok(statements[1].sql.includes('archived_at IS NOT NULL'));
});

test('creates a contact and list membership atomically after checking list ownership', async () => {
  const calls = [];
  const service = new ContactsService(database({
    transaction: async (work) => work({ query: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes('SELECT 1 FROM contact_lists')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      return { rows: sql.includes('INSERT INTO contacts') ? [row] : [], rowCount: 1 };
    } }),
    query: async (sql) => sql.includes('SELECT id, first_name') ? { rows: [] } : { rows: [] },
  }));
  await service.create(ownerA, { phone: '0772 123456', listId });
  assert.ok(calls.some(({ sql, values }) => sql.includes('SELECT 1 FROM contact_lists') && values[0] === listId && values[1] === ownerA));
  assert.ok(calls.some(({ sql, values }) => sql.includes('INSERT INTO contact_list_memberships') && values[1] === listId));
});

test('contact list operations scope by owner and reject duplicate membership', async () => {
  const calls = [];
  const duplicate = Object.assign(new Error('duplicate'), { code: '23505' });
  const service = new ContactListsService(database({
    query: async (sql, values) => { calls.push({ sql, values }); return { rows: [{ id: listId, name: 'VIP', description: null }] }; },
    transaction: async (work) => work({ query: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.includes('INSERT INTO contact_list_memberships')) throw duplicate;
      return { rows: [{ id: 'ok' }], rowCount: 1 };
    } }),
  }));
  await service.create(ownerA, { name: 'VIP' });
  await service.list(ownerA, { page: 1, limit: 25 });
  await service.get(ownerA, listId);
  assert.ok(calls.every(({ sql, values }) => !sql.includes('FROM contact_lists') || values.includes(ownerA)));
  await assert.rejects(service.addContact(ownerA, listId, contactId), ConflictException);
});

test('updates and deletes owned lists, manages membership, and deleting a list does not delete contacts', async () => {
  const calls = [];
  const service = new ContactListsService(database({
    query: async (sql, values) => {
      calls.push({ sql, values });
      if (sql.startsWith('DELETE FROM contact_lists')) return { rowCount: 1, rows: [] };
      return { rows: [{ id: listId, name: 'VIP', description: 'Group' }], rowCount: 1 };
    },
    transaction: async (work) => work({ query: async (sql, values) => {
      calls.push({ sql, values });
      return { rows: [{ id: 'membership-id', listId, contactId }], rowCount: 1 };
    } }),
  }));
  await service.update(ownerA, listId, { name: 'VIP' });
  await service.addContact(ownerA, listId, contactId);
  await service.removeContact(ownerA, listId, contactId);
  await service.remove(ownerA, listId);
  assert.ok(calls.every(({ values }) => values.includes(ownerA)));
  const deleteList = calls.find(({ sql }) => sql.startsWith('DELETE FROM contact_lists'));
  assert.ok(deleteList);
  assert.ok(!deleteList.sql.includes('DELETE FROM contacts'));
});

test('list members are searchable and paginated with owner-scoped member counts', async () => {
  const calls = [];
  const service = new ContactListsService(database({ query: async (sql, values) => {
    calls.push({ sql, values });
    if (sql.includes('SELECT count(*) AS total FROM contact_list_memberships')) return { rows: [{ total: '31' }] };
    if (sql.includes('FROM contact_list_memberships m JOIN contacts p')) return { rows: [{ id: contactId, firstName: 'Amina' }] };
    return { rows: [{ id: listId, name: 'VIP', memberCount: 34, activeMemberCount: 31 }] };
  } }));
  const result = await service.get(ownerA, listId, { page: 2, limit: 10, q: 'Amina' });
  assert.equal(result.pagination.pageCount, 4);
  assert.equal(result.contacts[0].firstName, 'Amina');
  const memberQuery = calls.at(-1);
  assert.ok(memberQuery.sql.includes('ILIKE $3'));
  assert.equal(memberQuery.values.at(-2), 10);
  assert.equal(memberQuery.values.at(-1), 10);
  assert.equal(memberQuery.values[0], ownerA);
});

test('rejects cross-owner membership before insertion', async () => {
  const calls = [];
  const service = new ContactListsService(database({ transaction: async (work) => work({ query: async (sql) => {
    calls.push(sql);
    return { rows: [], rowCount: 0 };
  } }) }));
  await assert.rejects(service.addContact(ownerB, listId, contactId), NotFoundException);
  assert.equal(calls.length, 1);
  assert.ok(!calls.some((sql) => sql.includes('INSERT INTO contact_list_memberships')));
});

test('returns unknown for each consent channel until recorded', async () => {
  const service = new ContactsService(database({ query: async (sql) => sql.includes('FROM contacts') ? { rows: [row] } : { rows: [] } }));
  const states = await service.consent(ownerA, contactId);
  assert.deepEqual(states.map(({ channel, state }) => [channel, state]), [['sms', 'unknown'], ['whatsapp', 'unknown'], ['email', 'unknown']]);
});

test('records grant and withdrawal events with matching current-state upserts in one transaction', async () => {
  const calls = [];
  const db = database({
    transaction: async (work) => work({ query: async (sql, values) => { calls.push({ sql, values }); return { rows: [{ id: contactId }], rowCount: 1 }; } }),
    query: async (sql) => sql.includes('FROM contacts') ? { rows: [row] } : { rows: [] },
  });
  const service = new ContactsService(db);
  await service.recordConsent(ownerA, contactId, { channel: 'sms', eventType: 'granted', source: 'web_form' });
  await service.recordConsent(ownerA, contactId, { channel: 'sms', eventType: 'withdrawn', source: 'reply' });
  const events = calls.filter(({ sql }) => sql.includes('INSERT INTO contact_consent_events'));
  const current = calls.filter(({ sql }) => sql.includes('INSERT INTO contact_channel_consents'));
  assert.deepEqual(events.map(({ values }) => values[2]), ['granted', 'withdrawn']);
  assert.deepEqual(current.map(({ values }) => values[2]), ['opted_in', 'opted_out']);
  assert.ok(calls.filter(({ sql }) => sql.includes('owner_user_id')).every(({ values }) => values.includes(ownerA)));
});

test('records channel-specific consent provenance without replacing or deleting event history', async () => {
  const calls = [];
  const db = database({
    transaction: async (work) => work({ query: async (sql, values) => { calls.push({ sql, values }); return { rows: [{ id: contactId }], rowCount: 1 }; } }),
    query: async (sql) => sql.includes('FROM contacts') ? { rows: [row] } : { rows: [] },
  });
  const service = new ContactsService(db);
  await service.recordConsent(ownerA, contactId, {
    channel: 'whatsapp', eventType: 'granted', source: 'online_signup_form', dateObtained: '2026-12-01',
    purpose: 'Service notices', evidenceReference: 'form-revision-4', evidenceDescription: 'Checkbox and form submission log',
  }, '203.0.113.5');
  await service.recordConsent(ownerA, contactId, { channel: 'whatsapp', eventType: 'withdrawn', source: 'user_request' });
  const events = calls.filter(({ sql }) => sql.includes('INSERT INTO contact_consent_events'));
  const current = calls.filter(({ sql }) => sql.includes('INSERT INTO contact_channel_consents'));
  assert.equal(events.length, 2);
  assert.equal(events[0].values[1], 'whatsapp');
  assert.equal(events[0].values[4].reference, 'form-revision-4');
  assert.equal(events[0].values[4].description, 'Checkbox and form submission log');
  assert.equal(events[0].values[5], '2026-12-01');
  assert.equal(events[0].values[6], 'Service notices');
  assert.equal(events[0].values[7], ownerA);
  assert.equal(events[0].values[8], '203.0.113.5');
  assert.equal(current[1].values[2], 'opted_out', 'withdrawal remains authoritative');
  assert.equal(calls.some(({ sql }) => sql.startsWith('DELETE FROM contact_consent_events')), false);
});

test('consent event failure prevents current-state update in the transaction callback', async () => {
  const calls = [];
  const db = database({ transaction: async (work) => {
    calls.push('begin');
    try {
      const result = await work({ query: async (sql) => {
        calls.push(sql);
        if (sql.includes('INSERT INTO contact_consent_events')) throw new Error('simulated write failure');
        return { rows: [{ id: contactId }], rowCount: 1 };
      } });
      calls.push('commit');
      return result;
    } catch (error) { calls.push('rollback'); throw error; }
  } });
  const service = new ContactsService(db);
  await assert.rejects(service.recordConsent(ownerA, contactId, { channel: 'email', eventType: 'granted', source: 'manual' }));
  assert.ok(calls.includes('rollback'));
  assert.ok(!calls.includes('commit'));
  assert.ok(!calls.some((entry) => typeof entry === 'string' && entry.includes('INSERT INTO contact_channel_consents')));
});
